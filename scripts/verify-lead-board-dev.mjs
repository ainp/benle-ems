#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
/**
 * dev 端验证：销售线索看板（未跟进 + 今日新增）
 *
 * 覆盖：
 *   1) PC: GET /api/leads/board/counts 返回 admin 视角完整字段
 *   2) PC: GET /api/leads/unfollowed?type=overdueFirstTouch 命中 SLA>24h 未首触的线索
 *   3) PC: GET /api/leads/unfollowed?type=overdueFollowUp 命中 SLA>7天 未续触
 *   4) PC: GET /api/leads/unfollowed?type=explicitUntouched 命中 progress=0
 *   5) PC: GET /api/leads/today 命中今日新增（且不含昨日）
 *   6) PC: POST /api/follow-ups 触发 firstTouchedAt + lastFollowUpAt 同步写入
 *   7) Mini: sales 角色行级过滤（看不到他人 lead）
 *   8) Mini: admin 视角看校区全部
 *   9) 排除：progress ∈ {5,6,7} 不进未跟进列表
 */

import { SignJWT } from "jose";
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

const BASE = process.env.BASE ?? "https://ems-dev-claude.ben-le.net";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const envText = readFileSync(new URL("../.env.development.local", import.meta.url), "utf8");
const secretLine = envText.split("\n").find((l) => l.startsWith("AUTH_SECRET="));
if (!secretLine) {
  console.error("✗ .env.development.local 缺少 AUTH_SECRET");
  process.exit(1);
}
const AUTH_SECRET = secretLine.split("=")[1].trim();
const SECRET_KEY = new TextEncoder().encode(AUTH_SECRET);

function signMiniToken(payload) {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(SECRET_KEY);
}

const failures = [];
const ok = (m) => console.log(`  ✅ ${m}`);
const fail = (m) => { console.log(`  ❌ ${m}`); failures.push(m); };
const note = (m) => console.log(`ℹ️  ${m}`);

function prismaExec(script) {
  const wrapped = `
    const { PrismaClient } = require('@prisma/client');
    const p = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
    (async () => { ${script} await p.$disconnect(); })().catch(e => { console.error(e); process.exit(1); });`;
  const b64 = Buffer.from(wrapped).toString("base64");
  return execSync(
    `docker exec app-claude node -e "eval(Buffer.from('${b64}','base64').toString())"`,
    { encoding: "utf8" },
  );
}

(async () => {
  const TAG = `lb_${Date.now().toString(36)}`;
  note(`TAG=${TAG}`);

  // ========== 0) 准备数据 ==========
  const prepOut = prismaExec(`
    const admin = await p.user.findFirst({ where: { username: '${ADMIN_USER}' }, select: { id: true, campusId: true } });
    if (!admin) { console.log('NO_ADMIN'); return; }
    const campusId = admin.campusId || (await p.campus.findFirst({ select: { id: true } }))?.id;
    if (!campusId) { console.log('NO_CAMPUS'); return; }
    const sales = await p.user.findFirst({ where: { username: 'test_sales' }, select: { id: true } });
    if (!sales) { console.log('NO_SALES'); return; }

    // 另一个销售（用 admin 当对照组，因为找不到第二个 sales 测试账号）
    const otherSales = admin;

    const now = new Date();
    const h26 = new Date(now.getTime() - 26 * 60 * 60 * 1000);
    const d8 = new Date(now.getTime() - 8 * 24 * 60 * 60 * 1000);
    const h2 = new Date(now.getTime() - 2 * 60 * 60 * 1000);

    async function mkLead(name, salesUserId, createdAt, progress, firstTouchedAt, lastFollowUpAt) {
      const stu = await p.student.create({
        data: { name, mobile: '13800${TAG.replace(/\\W/g, '').slice(-6).padEnd(6, '0')}', campusId },
        select: { id: true },
      });
      await p.studentDetail.create({ data: { studentId: stu.id } });
      const lead = await p.lead.create({
        data: {
          studentId: stu.id, campusId, salesUserId, followUpProgress: progress,
          firstTouchedAt, lastFollowUpAt, createdAt,
        },
        select: { id: true },
      });
      return { studentId: stu.id, leadId: lead.id };
    }

    // sales 名下：
    const a = await mkLead('${TAG}_A 超时未首触', sales.id, h26, 1, null, null);            // ✓ A 类
    const b = await mkLead('${TAG}_B 逾期未续触', sales.id, d8, 2, d8, d8);                  // ✓ B 类
    const c = await mkLead('${TAG}_C 显式未跟进', sales.id, now, 0, null, null);             // ✓ C 类
    const fresh = await mkLead('${TAG}_FRESH 今日新建', sales.id, h2, 1, null, null);        // 今日新增（h2 < 24h 不进 A）
    const closed = await mkLead('${TAG}_CLOSED 已成交', sales.id, h26, 5, h26, h26);         // 排除（progress=5）
    const dx = await mkLead('${TAG}_D 触发器测试', sales.id, h26, 1, null, null);            // 用例 6 专用（独立 lead，避免污染 A）

    // 其他销售名下（admin）：
    const oA = await mkLead('${TAG}_OTHER A', otherSales.id, h26, 1, null, null);            // sales 视角不应看到

    console.log('PREPARED:' + JSON.stringify({
      adminUserId: admin.id, salesUserId: sales.id, campusId,
      a, b, c, fresh, closed, dx, oA,
    }));
  `);
  const m = prepOut.match(/PREPARED:(\{.+\})/);
  if (!m) { console.error(`prep 失败：${prepOut}`); process.exit(1); }
  const T = JSON.parse(m[1]);
  note(`prep OK: sales=${T.salesUserId} campus=${T.campusId}`);

  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();

  // ========== 1) admin web 登录 ==========
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 20000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  note("admin 已登录");

  async function api(path, init) {
    return page.evaluate(async ([p, i]) => {
      const r = await fetch(p, { ...(i ?? {}), headers: { "Content-Type": "application/json", ...((i?.headers) ?? {}) } });
      try { return { status: r.status, body: await r.json() }; }
      catch { return { status: r.status, body: null }; }
    }, [path, init]);
  }

  // ========== 断言 1: counts 完整 ==========
  console.log("\n=== 用例 1: /api/leads/board/counts (admin) ===");
  const cnts = await api(`/api/leads/board/counts?campusId=${T.campusId}`);
  console.log(`  body: ${JSON.stringify(cnts.body)}`);
  if (cnts.status !== 200 || !cnts.body?.success) { fail(`counts 接口失败：${cnts.status}`); }
  else {
    const d = cnts.body.data;
    ok("counts: HTTP 200");
    // admin 视角看校区全部，所以 unfollowedTotal 应 ≥ 我们建的 3 个 sales + 1 admin
    if ((d.unfollowedTotal ?? 0) >= 4) ok(`counts: unfollowedTotal=${d.unfollowedTotal} 含我们插入的 4 条`);
    else fail(`counts: unfollowedTotal=${d.unfollowedTotal} 期望 ≥4`);
    if ((d.unfollowedByType?.overdueFirstTouch ?? 0) >= 2) ok(`A 类含 sales/admin 共 2 条`);
    else fail(`A 类计数错误: ${d.unfollowedByType?.overdueFirstTouch}`);
    if ((d.unfollowedByType?.overdueFollowUp ?? 0) >= 1) ok("B 类至少 1");
    else fail(`B 类计数错误: ${d.unfollowedByType?.overdueFollowUp}`);
    if ((d.unfollowedByType?.explicitUntouched ?? 0) >= 1) ok("C 类至少 1");
    else fail(`C 类计数错误: ${d.unfollowedByType?.explicitUntouched}`);
    if ((d.newLeadsToday ?? 0) >= 2) ok(`今日新增至少 2 (含 C + FRESH)`);
    else fail(`今日新增错误: ${d.newLeadsToday}`);
  }

  // ========== 断言 2: 未跟进 type=overdueFirstTouch ==========
  console.log("\n=== 用例 2: type=overdueFirstTouch ===");
  const r2 = await api(`/api/leads/unfollowed?campusId=${T.campusId}&type=overdueFirstTouch&pageSize=50`);
  const ids2 = (r2.body?.data ?? []).map((l) => l.id);
  if (ids2.includes(T.a.leadId)) ok("A 命中 overdueFirstTouch");
  else fail(`A=${T.a.leadId} 未命中 overdueFirstTouch`);
  if (!ids2.includes(T.fresh.leadId)) ok("FRESH 不在 overdueFirstTouch（<24h）");
  else fail("FRESH 误命中 overdueFirstTouch");
  if (!ids2.includes(T.closed.leadId)) ok("CLOSED (progress=5) 被排除");
  else fail("CLOSED 误命中");

  // ========== 断言 3: 未跟进 type=overdueFollowUp ==========
  console.log("\n=== 用例 3: type=overdueFollowUp ===");
  const r3 = await api(`/api/leads/unfollowed?campusId=${T.campusId}&type=overdueFollowUp&pageSize=50`);
  const ids3 = (r3.body?.data ?? []).map((l) => l.id);
  if (ids3.includes(T.b.leadId)) ok("B 命中 overdueFollowUp");
  else fail(`B=${T.b.leadId} 未命中`);

  // ========== 断言 4: 未跟进 type=explicitUntouched ==========
  console.log("\n=== 用例 4: type=explicitUntouched ===");
  const r4 = await api(`/api/leads/unfollowed?campusId=${T.campusId}&type=explicitUntouched&pageSize=50`);
  const ids4 = (r4.body?.data ?? []).map((l) => l.id);
  if (ids4.includes(T.c.leadId)) ok("C 命中 explicitUntouched");
  else fail(`C=${T.c.leadId} 未命中`);

  // ========== 断言 5: 今日新增 ==========
  console.log("\n=== 用例 5: /api/leads/today ===");
  const r5 = await api(`/api/leads/today?campusId=${T.campusId}&pageSize=50`);
  const ids5 = (r5.body?.data ?? []).map((l) => l.id);
  if (ids5.includes(T.fresh.leadId)) ok("FRESH 在今日新增");
  else fail("FRESH 未在今日新增");
  if (ids5.includes(T.c.leadId)) ok("C 也在今日新增（不去重）");
  else fail("C 不在今日新增（口径 D 决策错误）");
  if (!ids5.includes(T.b.leadId)) ok("B (8 天前) 不在今日新增");
  else fail("B 误在今日新增");

  // ========== 断言 6: POST /api/follow-ups 触发时间戳（用独立 lead D，不污染 A） ==========
  console.log("\n=== 用例 6: createFollowUp 同步时间戳 ===");
  const before = await api(`/api/leads/${T.dx.leadId}`);
  const beforeFirst = before.body?.data?.firstTouchedAt;
  const r6 = await api(`/api/follow-ups`, {
    method: "POST",
    body: JSON.stringify({
      studentId: T.dx.studentId,
      leadId: T.dx.leadId,
      campusId: T.campusId,
      contactType: 1,
      detail: `${TAG} 首次电话`,
    }),
  });
  if (r6.status === 200 && r6.body?.success) ok("POST follow-ups 200");
  else { fail(`POST follow-ups 失败：${JSON.stringify(r6.body)}`); }
  const after = await api(`/api/leads/${T.dx.leadId}`);
  const afterFirst = after.body?.data?.firstTouchedAt;
  const afterLast = after.body?.data?.lastFollowUpAt;
  if (!beforeFirst && afterFirst) ok("firstTouchedAt 写入");
  else fail(`firstTouchedAt 未写入 before=${beforeFirst} after=${afterFirst}`);
  if (afterLast) ok("lastFollowUpAt 写入");
  else fail(`lastFollowUpAt 未写入`);

  // ========== 断言 7: Mini sales 行级过滤 ==========
  console.log("\n=== 用例 7: Mini sales 行级过滤 ===");
  const salesToken = await signMiniToken({
    userId: T.salesUserId,
    userType: "staff",
    roles: ["sales"],
    campusIds: [T.campusId],
  });
  const minR = await fetch(`${BASE}/api/wechat/mini/leads/unfollowed?campusId=${T.campusId}&type=all&pageSize=50`, {
    headers: { Authorization: `Bearer ${salesToken}` },
  });
  const minJ = await minR.json();
  const minIds = (minJ?.data ?? []).map((l) => l.id);
  if (minIds.includes(T.a.leadId)) ok("Mini-sales 看到自己 A");
  else fail("Mini-sales 未看到自己 A");
  if (!minIds.includes(T.oA.leadId)) ok("Mini-sales 看不到 admin 的 OTHER A");
  else fail("Mini-sales 越权看到了 admin 的 OTHER A");

  // ========== 断言 8: Mini admin/super_admin 看校区全部 ==========
  console.log("\n=== 用例 8: Mini admin 看全部 ===");
  const adminToken = await signMiniToken({
    userId: T.adminUserId,
    userType: "staff",
    roles: ["super_admin"],
    campusIds: [T.campusId],
  });
  const minR2 = await fetch(`${BASE}/api/wechat/mini/leads/unfollowed?campusId=${T.campusId}&type=all&pageSize=50`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  const minJ2 = await minR2.json();
  const minIds2 = (minJ2?.data ?? []).map((l) => l.id);
  if (minIds2.includes(T.a.leadId) && minIds2.includes(T.oA.leadId)) ok("Mini-admin 同时看到 sales 与 admin 的 lead");
  else fail(`Mini-admin 应看全部，实际 ids=${minIds2.length}`);

  // ========== 断言 9: Mini sales workbench badge ==========
  console.log("\n=== 用例 9: Mini sales workbench badge = unfollowedTotal ===");
  const wbR = await fetch(`${BASE}/api/wechat/mini/me/workbench`, {
    headers: { Authorization: `Bearer ${salesToken}` },
  });
  const wbJ = await wbR.json();
  console.log(`  workbench: ${JSON.stringify(wbJ?.data)}`);
  if (wbJ?.data?.workbench === "sales" && wbJ?.data?.badge >= 3) ok(`sales badge=${wbJ.data.badge} 含 A/B/C`);
  else fail(`sales badge 异常: ${JSON.stringify(wbJ?.data)}`);

  await browser.close();

  // ========== 清理 ==========
  prismaExec(`
    const tag = '${TAG}';
    const leads = await p.lead.findMany({ where: { student: { name: { contains: tag } } }, select: { id: true, studentId: true } });
    const leadIds = leads.map(l => l.id);
    const studentIds = leads.map(l => l.studentId);
    await p.followUp.deleteMany({ where: { leadId: { in: leadIds } } });
    await p.lead.deleteMany({ where: { id: { in: leadIds } } });
    await p.studentDetail.deleteMany({ where: { studentId: { in: studentIds } } });
    await p.student.deleteMany({ where: { id: { in: studentIds } } });
    console.log('CLEANED ' + leadIds.length);
  `);
  note("测试数据清理完成");

  console.log("\n=== 总结 ===");
  if (failures.length === 0) {
    console.log("✅ 全部断言通过");
    process.exit(0);
  } else {
    console.log(`❌ ${failures.length} 个失败:`);
    failures.forEach((f) => console.log(`  - ${f}`));
    process.exit(1);
  }
})().catch((e) => { console.error(e); process.exit(1); });
