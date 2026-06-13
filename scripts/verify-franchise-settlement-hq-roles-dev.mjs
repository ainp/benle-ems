#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M3-A 修复验证（dev）：HQ 三子角色边界（hq_finance / hq_admin / hq_bd）
//
// 触发本验证的根因：Codex stop-time review 指出
//   1. franchise:read 仅 super_admin → hq_finance 调 /api/organizations 403 → 生成路径断裂
//   2. service generateSettlement 守卫用 isHq（含 hq_admin/hq_bd）与"仅总部财务"语义不一致
//
// 修复后断言：
//   ┌────────┬─────────────┬──────────────┬──────────────┬────────────┬──────────────┐
//   │ 角色    │ sidebar 菜单 │ /api/orgs    │ 生成月结 API  │ 生成按钮 UI │ 核销/重置 API │
//   ├────────┼─────────────┼──────────────┼──────────────┼────────────┼──────────────┤
//   │ hq_fin │ ✓           │ 200          │ 200          │ 可见       │ 200          │
//   │ hq_adm │ ✓           │ 200          │ 403          │ 不可见     │ 403          │
//   │ hq_bd  │ ✓           │ 403          │ 403          │ 不可见     │ 403          │
//   └────────┴─────────────┴──────────────┴──────────────┴────────────┴──────────────┘
//
// 跑法：node scripts/verify-franchise-settlement-hq-roles-dev.mjs

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";
const HQ_ORG_ID = process.env.HQ_ORG_ID ?? "cmpdxdogw0000o8010jpeezqa";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

function psql(sql) {
  return execSync(
    `docker exec postgres-claude psql -U ems -d ems -t -A -c ${JSON.stringify(sql)}`,
    { encoding: "utf8" }
  ).trim();
}

function prismaExec(script) {
  const wrapped = `const { PrismaClient } = require('@prisma/client');
  const { hash } = require('bcryptjs');
  const p = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
  (async () => { ${script} await p.$disconnect(); })().catch(e => { console.error(e); process.exit(1); });`;
  const b64 = Buffer.from(wrapped).toString("base64");
  return execSync(
    `docker exec app-claude node -e "eval(Buffer.from('${b64}','base64').toString())"`,
    { encoding: "utf8" }
  );
}

const STAMP = Date.now();
const PERIOD_MONTH = (() => {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
})();
const TEST_ORG_CODE = `T_FS_HQ_${STAMP}`;
const TEST_ORG_CODE_B = `T_FS_HQ_B_${STAMP}`; // 第二个加盟商，验证跨主体拦截
const FIN_USER = `__e2e_fs_hq_fin_${STAMP}`;
const ADM_USER = `__e2e_fs_hq_adm_${STAMP}`;
const BD_USER  = `__e2e_fs_hq_bd_${STAMP}`;
const LINE_FIN_USER = `__e2e_fs_line_fin_${STAMP}`; // 一线 finance（非 HQ，挂加盟商 B 校区）
const PASS = adminPass();

const cleanup = { orgId: null, orgIdB: null, campusId: null, campusIdB: null, agId: null, settlementId: null,
  studentId: null, orderId: null, itemId: null, periodId: null, paymentId: null,
  userIds: [] };

async function doCleanup() {
  try {
    if (cleanup.settlementId) psql(`DELETE FROM franchise_settlements WHERE id = '${cleanup.settlementId}'`);
    if (cleanup.orgId) psql(`DELETE FROM franchise_settlements WHERE "organizationId" = '${cleanup.orgId}'`);
    if (cleanup.agId) psql(`DELETE FROM franchise_agreements WHERE id = '${cleanup.agId}'`);
    if (cleanup.paymentId) psql(`DELETE FROM payments WHERE id = '${cleanup.paymentId}'`);
    if (cleanup.periodId) psql(`DELETE FROM order_item_periods WHERE id = '${cleanup.periodId}'`);
    if (cleanup.itemId) psql(`DELETE FROM order_items WHERE id = '${cleanup.itemId}'`);
    if (cleanup.orderId) psql(`DELETE FROM orders WHERE id = '${cleanup.orderId}'`);
    if (cleanup.studentId) psql(`DELETE FROM students WHERE id = '${cleanup.studentId}'`);
    for (const uid of cleanup.userIds) {
      psql(`DELETE FROM user_organizations WHERE "userId" = '${uid}'`);
      psql(`DELETE FROM user_campuses WHERE "userId" = '${uid}'`);
      psql(`DELETE FROM user_roles WHERE "userId" = '${uid}'`);
      psql(`DELETE FROM users WHERE id = '${uid}'`);
    }
    if (cleanup.campusId) psql(`DELETE FROM campuses WHERE id = '${cleanup.campusId}'`);
    if (cleanup.campusIdB) psql(`DELETE FROM campuses WHERE id = '${cleanup.campusIdB}'`);
    if (cleanup.orgId) psql(`DELETE FROM organizations WHERE id = '${cleanup.orgId}'`);
    if (cleanup.orgIdB) psql(`DELETE FROM organizations WHERE id = '${cleanup.orgIdB}'`);
    note("cleanup 完成");
  } catch (e) { console.error("[cleanup]", e.message); }
}

function seedFixture() {
  const monthStartIso = `${PERIOD_MONTH}-15T08:00:00.000Z`;
  const script = `
    const stamp = ${STAMP};
    const pwHash = await hash('${PASS}', 12);
    const financeRole = await p.role.findFirst({ where: { code: 'finance' }, select: { id: true } });
    if (!financeRole) { console.error('NO_FINANCE_ROLE'); process.exit(1); }
    // 1) 加盟商 A + 协议 + Payment（HQ 财务测试主力夹具）
    const org = await p.organization.create({ data: {
      code: '${TEST_ORG_CODE}', name: 'M3 HQ 边界测试-' + stamp, type: 'franchisee', status: 1,
    }});
    const campus = await p.campus.create({ data: {
      name: 'M3 HQ 测试校区-' + stamp, organizationId: org.id, status: 1,
    }});
    // 1b) 加盟商 B + 校区（用于挂一线 finance，验跨主体拦截）
    const orgB = await p.organization.create({ data: {
      code: '${TEST_ORG_CODE_B}', name: 'M3 HQ B 主体-' + stamp, type: 'franchisee', status: 1,
    }});
    const campusB = await p.campus.create({ data: {
      name: 'M3 HQ B 校区-' + stamp, organizationId: orgB.id, status: 1,
    }});
    const ag = await p.franchiseAgreement.create({ data: {
      organizationId: org.id, contractNo: 'FS-HQ-' + stamp,
      effectiveFrom: new Date('${PERIOD_MONTH}-01T00:00:00.000Z'),
      effectiveTo: new Date('2099-12-31T00:00:00.000Z'),
      status: 1, royaltyRate: 0.10, royaltyBase: 'gross_revenue',
      monthlyManagementFee: 2000, settlementDay: 10,
    }});
    const stu = await p.student.create({ data: {
      name: 'M3 HQ 学生-' + stamp, campusId: campus.id, organizationId: org.id,
    }});
    const order = await p.order.create({ data: {
      no: 'O_M3HQ_' + stamp, studentId: stu.id, campusId: campus.id, organizationId: org.id,
      status: 10, totalPrice: 8000, payPrice: 8000,
    }});
    const item = await p.orderItem.create({ data: {
      orderId: order.id, courseName: 'M3 HQ 课程',
      period: 8, quantity: 1, originalPrice: 8000, payPrice: 8000,
    }});
    const period = await p.orderItemPeriod.create({ data: {
      orderItemId: item.id, seqNo: 1, periodHours: 8,
      tuitionOriginal: 6000, tuition: 6000,
      textbookOriginalPrice: 2000, textbookPaid: 2000,
    }});
    const pay = await p.payment.create({ data: {
      no: 'P_M3HQ_' + stamp, bizType: 'order', orderId: order.id,
      organizationId: org.id, price: 8000, status: 10,
      payMethod: 'offline', successTime: new Date('${monthStartIso}'),
    }});

    // 2) 三个 HQ 子角色测试账号：UserOrganization 关联到 HQ org（${HQ_ORG_ID}）
    const fin = await p.user.create({ data: {
      username: '${FIN_USER}', passwordHash: pwHash, nickname: 'HQ 财务-' + stamp, status: 1,
      mobile: '13910' + (stamp % 100000),
      userOrganizations: { create: [{ organizationId: '${HQ_ORG_ID}', scopeRole: 'hq_finance' }] },
    }, select: { id: true } });
    const adm = await p.user.create({ data: {
      username: '${ADM_USER}', passwordHash: pwHash, nickname: 'HQ 行政-' + stamp, status: 1,
      mobile: '13911' + (stamp % 100000),
      userOrganizations: { create: [{ organizationId: '${HQ_ORG_ID}', scopeRole: 'hq_admin' }] },
    }, select: { id: true } });
    const bd = await p.user.create({ data: {
      username: '${BD_USER}', passwordHash: pwHash, nickname: 'HQ BD-' + stamp, status: 1,
      mobile: '13912' + (stamp % 100000),
      userOrganizations: { create: [{ organizationId: '${HQ_ORG_ID}', scopeRole: 'hq_bd' }] },
    }, select: { id: true } });
    // 3) 一线 finance（加盟商 B 校区财务，无 HQ scopeRole，orgScopeAll=false）— 验跨主体拦截
    const lineFin = await p.user.create({ data: {
      username: '${LINE_FIN_USER}', passwordHash: pwHash, nickname: '一线财务 B-' + stamp, status: 1,
      mobile: '13913' + (stamp % 100000),
      userRoles: { create: [{ roleId: financeRole.id }] },
      userCampuses: { create: [{ campusId: campusB.id }] },
    }, select: { id: true } });

    console.log(JSON.stringify({
      orgId: org.id, orgIdB: orgB.id, campusId: campus.id, campusIdB: campusB.id, agId: ag.id,
      studentId: stu.id, orderId: order.id, itemId: item.id,
      periodId: period.id, paymentId: pay.id,
      finId: fin.id, admId: adm.id, bdId: bd.id, lineFinId: lineFin.id,
    }));
  `;
  const out = prismaExec(script).trim().split("\n").pop();
  return JSON.parse(out);
}

async function login(page, username, password) {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', username);
  await page.fill('input[type="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
}

const browser = await chromium.launch({ headless: true });
await (async () => {
try {
  const fx = seedFixture();
  cleanup.orgId = fx.orgId; cleanup.orgIdB = fx.orgIdB;
  cleanup.campusId = fx.campusId; cleanup.campusIdB = fx.campusIdB; cleanup.agId = fx.agId;
  cleanup.studentId = fx.studentId; cleanup.orderId = fx.orderId; cleanup.itemId = fx.itemId;
  cleanup.periodId = fx.periodId; cleanup.paymentId = fx.paymentId;
  cleanup.userIds = [fx.finId, fx.admId, fx.bdId, fx.lineFinId];
  ok(`Case0 注入 2 个加盟商 + Payment + 4 个测试账号（HQ finance/admin/bd + 一线 finance）`);

  // ============ hq_finance 视角：完整路径打通 ============
  {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await ctx.newPage();
    await login(page, FIN_USER, PASS);

    const orgsResp = await page.evaluate(async () => (await fetch("/api/organizations")).status);
    if (orgsResp === 200) ok("Case1.1 hq_finance GET /api/organizations 200（生成路径下拉可加载）");
    else fail(`Case1.1 hq_finance /api/organizations 应 200，实际 ${orgsResp}`);

    const genResp = await page.evaluate(async ({ orgId, month }) => {
      const r = await fetch("/api/franchise-settlements", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ organizationId: orgId, periodMonth: month }),
      });
      return { status: r.status, json: await r.json() };
    }, { orgId: cleanup.orgId, month: PERIOD_MONTH });
    if (genResp.status === 200 && genResp.json?.data?.id) {
      cleanup.settlementId = genResp.json.data.id;
      ok(`Case1.2 hq_finance POST generate 200，settlement.id=${cleanup.settlementId}`);
    } else fail(`Case1.2 hq_finance generate 应 200，实际 ${JSON.stringify(genResp)}`);

    await page.goto(`${BASE}/admin/franchise/settlements`);
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    const sidebar = await page.locator('aside nav a').filter({ hasText: "加盟分润" }).count();
    if (sidebar >= 1) ok("Case1.3 hq_finance sidebar 出现「加盟分润」菜单");
    else fail("Case1.3 hq_finance sidebar 缺菜单");

    const genBtn = await page.locator('button', { hasText: "生成本月月结" }).count();
    if (genBtn === 1) ok("Case1.4 hq_finance「生成本月月结」按钮可见");
    else fail(`Case1.4 hq_finance 应见生成按钮，count=${genBtn}`);

    // 把 settlement 推到 status=3 测核销
    await page.evaluate(async (id) => fetch(`/api/franchise-settlements/${id}/confirm`, { method: "POST" }), cleanup.settlementId);
    await page.evaluate(async (id) => fetch(`/api/franchise-settlements/${id}/paid`, {
      method: "POST", headers: { "content-type": "application/json" }, body: "{}",
    }), cleanup.settlementId);
    const reconResp = await page.evaluate(async (id) => {
      const r = await fetch(`/api/franchise-settlements/${id}/reconcile`, { method: "POST" });
      return { status: r.status, json: await r.json() };
    }, cleanup.settlementId);
    if (reconResp.status === 200 && reconResp.json?.data?.status === 5) {
      ok("Case1.5 hq_finance reconcile 3→5 成功");
    } else fail(`Case1.5 hq_finance reconcile 应 200/status=5，实际 ${JSON.stringify(reconResp)}`);

    await ctx.close();
  }

  // ============ hq_admin 视角：可读可代签，财务写动作 403 ============
  {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await ctx.newPage();
    await login(page, ADM_USER, PASS);

    const orgsResp = await page.evaluate(async () => (await fetch("/api/organizations")).status);
    if (orgsResp === 200) ok("Case2.1 hq_admin GET /api/organizations 200（投影 super_admin 命中 franchise:read）");
    else fail(`Case2.1 hq_admin /api/organizations 应 200，实际 ${orgsResp}`);

    // 生成 API 应 403 — hq_admin 不是财务
    const genResp = await page.evaluate(async ({ orgId }) => {
      const r = await fetch("/api/franchise-settlements", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ organizationId: orgId, periodMonth: "2099-01" }),
      });
      return { status: r.status, json: await r.json() };
    }, { orgId: cleanup.orgId });
    if (genResp.status === 403 && /仅总部财务/.test(genResp.json?.error?.message ?? "")) {
      ok("Case2.2 hq_admin POST generate → 403「仅总部财务可生成月结」（边界收紧生效）");
    } else fail(`Case2.2 hq_admin generate 应 403 仅总部财务，实际 ${JSON.stringify(genResp)}`);

    await page.goto(`${BASE}/admin/franchise/settlements`);
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    const sidebar = await page.locator('aside nav a').filter({ hasText: "加盟分润" }).count();
    if (sidebar >= 1) ok("Case2.3 hq_admin sidebar 出现「加盟分润」菜单（可读视角）");
    else fail("Case2.3 hq_admin sidebar 缺菜单");

    const genBtn = await page.locator('button', { hasText: "生成本月月结" }).count();
    if (genBtn === 0) ok("Case2.4 hq_admin「生成本月月结」按钮 NOT 可见（isHqFinance=false 切片生效）");
    else fail(`Case2.4 hq_admin 不应见生成按钮，count=${genBtn}`);

    // settlement 已经在上一步推到 status=5（已核销）— 再调 reconcile 应 INVALID_STATE，不是 403
    //   为了验"非财务不能核销"边界，造一个新月结到 status=3 后让 hq_admin 试核销 → 应 403
    //   简化：直接用现有 settlement 走 reopen（status=5 无法 reopen，状态错），看错误码足以判定
    //   更准确的做法：service 在 isHqFinance=false 时不会先到 status 检查，所以直接 403
    const reconResp = await page.evaluate(async (id) => {
      const r = await fetch(`/api/franchise-settlements/${id}/reconcile`, { method: "POST" });
      return { status: r.status, json: await r.json() };
    }, cleanup.settlementId);
    if (reconResp.status === 403 && /仅总部财务/.test(reconResp.json?.error?.message ?? "")) {
      ok("Case2.5 hq_admin POST reconcile → 403「仅总部财务可核销月结」");
    } else fail(`Case2.5 hq_admin reconcile 应 403，实际 ${JSON.stringify(reconResp)}`);

    const reopenResp = await page.evaluate(async (id) => {
      const r = await fetch(`/api/franchise-settlements/${id}/reopen`, { method: "POST" });
      return { status: r.status, json: await r.json() };
    }, cleanup.settlementId);
    if (reopenResp.status === 403 && /仅总部财务/.test(reopenResp.json?.error?.message ?? "")) {
      ok("Case2.6 hq_admin POST reopen → 403「仅总部财务可重置争议」");
    } else fail(`Case2.6 hq_admin reopen 应 403，实际 ${JSON.stringify(reopenResp)}`);

    await ctx.close();
  }

  // ============ hq_bd 视角：进得了路由但下拉空 + 写动作全 403 ============
  {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await ctx.newPage();
    await login(page, BD_USER, PASS);

    // hq_bd 投影=sales，franchise:read 不命中 → 403
    const orgsResp = await page.evaluate(async () => (await fetch("/api/organizations")).status);
    if (orgsResp === 403) ok("Case3.1 hq_bd GET /api/organizations → 403（投影 sales 不命中 franchise:read，符合 BD 职责边界）");
    else fail(`Case3.1 hq_bd /api/organizations 应 403，实际 ${orgsResp}`);

    // 但 GET /api/franchise-settlements 200（assertCanAccessSettlements 用 orgScopeAll 判定）
    const listResp = await page.evaluate(async () => (await fetch("/api/franchise-settlements")).status);
    if (listResp === 200) ok("Case3.2 hq_bd GET /api/franchise-settlements 200（orgScopeAll=true 准入）");
    else fail(`Case3.2 hq_bd /api/franchise-settlements 应 200，实际 ${listResp}`);

    // 生成 API → 403
    const genResp = await page.evaluate(async ({ orgId }) => {
      const r = await fetch("/api/franchise-settlements", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ organizationId: orgId, periodMonth: "2099-02" }),
      });
      return { status: r.status, json: await r.json() };
    }, { orgId: cleanup.orgId });
    if (genResp.status === 403 && /仅总部财务/.test(genResp.json?.error?.message ?? "")) {
      ok("Case3.3 hq_bd POST generate → 403（边界收紧生效）");
    } else fail(`Case3.3 hq_bd generate 应 403，实际 ${JSON.stringify(genResp)}`);

    await page.goto(`${BASE}/admin/franchise/settlements`);
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    const sidebar = await page.locator('aside nav a').filter({ hasText: "加盟分润" }).count();
    if (sidebar >= 1) ok("Case3.4 hq_bd sidebar 出现「加盟分润」菜单（可读视角）");
    else fail("Case3.4 hq_bd sidebar 缺菜单");

    const genBtn = await page.locator('button', { hasText: "生成本月月结" }).count();
    if (genBtn === 0) ok("Case3.5 hq_bd「生成本月月结」按钮 NOT 可见");
    else fail(`Case3.5 hq_bd 不应见生成按钮，count=${genBtn}`);

    await ctx.close();
  }

  // ============ 一线 finance（B 主体校区财务）：行级裁剪兜底拒跨主体 ============
  //   franchise:read 命中（finance 在矩阵内）→ /api/organizations 200，
  //   但 service listOrganizations 按 orgScopeAll=false + orgIds=[orgB] 行级裁剪 →
  //   只能看到 orgB 自家，看不到 orgA / HQ / 其他加盟商（Codex stop-time review v2 修复）
  {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await ctx.newPage();
    await login(page, LINE_FIN_USER, PASS);

    const orgsResp = await page.evaluate(async () => {
      const r = await fetch("/api/organizations");
      return { status: r.status, json: await r.json() };
    });
    if (orgsResp.status === 200 && Array.isArray(orgsResp.json?.data)) {
      const ids = orgsResp.json.data.map((o) => o.id);
      const hasSelf = ids.includes(cleanup.orgIdB);
      const leakedHq = ids.includes(HQ_ORG_ID);
      const leakedA = ids.includes(cleanup.orgId);
      if (hasSelf && !leakedHq && !leakedA && ids.length <= 2) {
        ok(`Case4.1 一线 finance /api/organizations 仅返回自家所属 org（${ids.length} 条，含 orgB ✓，不含 HQ/orgA）`);
      } else {
        fail(`Case4.1 跨主体泄露！ids=${JSON.stringify(ids)} hasSelf=${hasSelf} leakedHq=${leakedHq} leakedA=${leakedA}`);
      }
    } else fail(`Case4.1 一线 finance /api/organizations 应 200，实际 ${JSON.stringify(orgsResp)}`);

    // settlement 路由：一线 finance 不在 HQ 也不在 franchisee_*，应被 assertCanAccessSettlements 拒
    const sListResp = await page.evaluate(async () => (await fetch("/api/franchise-settlements")).status);
    if (sListResp === 403) ok("Case4.2 一线 finance GET /api/franchise-settlements → 403（非 HQ + 非 franchisee_*，settlement 路由准入拒）");
    else fail(`Case4.2 一线 finance settlement 列表应 403，实际 ${sListResp}`);

    const lineFinGen = await page.evaluate(async ({ orgId }) => {
      const r = await fetch("/api/franchise-settlements", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ organizationId: orgId, periodMonth: "2099-03" }),
      });
      return { status: r.status, json: await r.json() };
    }, { orgId: cleanup.orgId });
    if (lineFinGen.status === 403) ok("Case4.3 一线 finance POST generate → 403（双层守卫兜底）");
    else fail(`Case4.3 一线 finance generate 应 403，实际 ${JSON.stringify(lineFinGen)}`);

    await ctx.close();
  }

  // ============ hq_finance 二次复核：仍能看全部加盟商（cleanup 已经把 orgA 删了，跑前再生成一条） ============
  //   仅断言：hq_finance 视角 /api/organizations 至少能命中 HQ + orgB（确认行级裁剪没误伤 HQ 视角）
  {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await ctx.newPage();
    await login(page, FIN_USER, PASS);
    const orgsResp = await page.evaluate(async () => {
      const r = await fetch("/api/organizations");
      return { status: r.status, json: await r.json() };
    });
    if (orgsResp.status === 200 && Array.isArray(orgsResp.json?.data)) {
      const ids = orgsResp.json.data.map((o) => o.id);
      const seesHq = ids.includes(HQ_ORG_ID);
      const seesA = ids.includes(cleanup.orgId);
      const seesB = ids.includes(cleanup.orgIdB);
      if (seesHq && seesA && seesB && ids.length >= 3) {
        ok(`Case5 hq_finance 仍看全部主体（${ids.length} 条，含 HQ + orgA + orgB ✓）— 行级裁剪未误伤 HQ`);
      } else fail(`Case5 hq_finance 应看到全部主体，ids=${JSON.stringify(ids)}`);
    } else fail(`Case5 hq_finance /api/organizations 应 200，实际 ${JSON.stringify(orgsResp)}`);
    await ctx.close();
  }

} finally {
  await browser.close();
  await doCleanup();
}
})();

if (process.exitCode === 1) console.log("\n❌ M3-A HQ 三子角色 + 一线 finance 边界 dev 存在失败项");
else console.log("\n🎉 M3-A HQ 三子角色 + 一线 finance 跨主体拦截 dev 全部断言通过");
