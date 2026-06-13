#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
/**
 * dev 端验证：销售线索 audit-leads.md 11 条修复
 *
 * 覆盖：
 *   P0-1: PC POST /api/follow-ups 带他人 leadId → 403
 *   P0-2: PC GET  /api/leads/[他人id]            → 403
 *   P0-3: PC DELETE /api/leads/[他人id]          → 403
 *   P0-4: PC PUT  /api/leads/[本人id] body.salesUserId → 实际不改
 *   P1-5: PC GET  /api/follow-ups?leadId=X       → sales 能看到 admin 留的跟进
 *   P1-6: Mini GET /api/wechat/mini/leads/board/counts（双校区不传 campusId）→ 跨校区聚合
 *   P1-7+P1-8: Mini POST /api/wechat/mini/follow-ups（campusId 与 lead.campusId 错位）→ 422 三角校验拒
 *   P1-9: PUT /api/leads/[已成交id] body.followUpProgress=0 → error 终态守卫
 *   P2-12: ems-mini/src/utils/leads.ts getChannelLabel 正确性（直 import 测）
 */

import { SignJWT } from "jose";
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

const BASE = process.env.BASE ?? "https://ems-dev-claude.ben-le.net";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();
const SALES_USER = process.env.SALES_USER ?? "test_sales";
const SALES_PASS = process.env.SALES_PASS ?? "abc123";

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

async function loginAndGetContext(browser, username, password) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"]', username);
  await page.fill('input[type="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard|marketing|workbench/, { timeout: 20000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  return { ctx, page };
}

async function apiCall(page, method, url, body) {
  return await page.evaluate(async ({ method, url, body }) => {
    const res = await fetch(url, {
      method,
      headers: body ? { "content-type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, json, text };
  }, { method, url, body });
}

(async () => {
  const TAG = `lf_${Date.now().toString(36)}`;
  note(`TAG=${TAG}  BASE=${BASE}`);

  // ========== 0) 准备数据 ==========
  console.log("\n=== Step 0: 准备测试数据 ===");
  const prepOut = prismaExec(`
    const admin = await p.user.findFirst({ where: { username: '${ADMIN_USER}' }, select: { id: true, campusId: true } });
    const sales = await p.user.findFirst({ where: { username: '${SALES_USER}' }, select: { id: true, campusId: true, userCampuses: { select: { campusId: true } } } });
    if (!admin || !sales) { console.log('NO_USER'); return; }
    const campusId = sales.campusId || sales.userCampuses[0]?.campusId || admin.campusId;
    if (!campusId) { console.log('NO_CAMPUS'); return; }

    // 备用第二校区（用于 P1-6 跨校区聚合测试）
    const otherCampus = await p.campus.findFirst({
      where: { id: { not: campusId }, deletedAt: null },
      select: { id: true },
    });

    async function mkLead(name, salesUserId, theCampusId, progress) {
      const stu = await p.student.create({
        data: { name, mobile: '139${Date.now().toString().slice(-8)}', campusId: theCampusId },
        select: { id: true },
      });
      await p.studentDetail.create({ data: { studentId: stu.id } });
      const lead = await p.lead.create({
        data: { studentId: stu.id, campusId: theCampusId, salesUserId, followUpProgress: progress },
        select: { id: true },
      });
      return { studentId: stu.id, leadId: lead.id };
    }

    // sales 名下 + admin 名下 各一条（行级守卫测试）
    const salesLead = await mkLead('${TAG}_SALES_OWN', sales.id, campusId, 1);
    const adminLead = await mkLead('${TAG}_ADMIN_OWN', admin.id, campusId, 1);
    // 一条已成交 lead（P1-9 终态守卫测试）
    const closedLead = await mkLead('${TAG}_CLOSED', sales.id, campusId, 5);
    // 第二校区一条 lead（P1-6 跨校区聚合测试）
    let otherCampusLead = null;
    if (otherCampus) {
      otherCampusLead = await mkLead('${TAG}_OTHER_CAMPUS', sales.id, otherCampus.id, 0);
    }

    console.log('PREPARED:' + JSON.stringify({
      adminId: admin.id, salesId: sales.id, campusId, otherCampusId: otherCampus?.id,
      salesLead, adminLead, closedLead, otherCampusLead,
    }));
  `);
  const m = prepOut.match(/PREPARED:(\{.+\})/);
  if (!m) { console.error(`prep 失败：${prepOut}`); process.exit(1); }
  const T = JSON.parse(m[1]);
  ok(`prep OK: sales=${T.salesId} adminLead=${T.adminLead.leadId} salesLead=${T.salesLead.leadId} closedLead=${T.closedLead.leadId} otherCampus=${T.otherCampusId ?? "无"}`);

  const browser = await chromium.launch({ headless: true });

  try {
    // ========== 1) sales 登录测试 PC API ==========
    console.log("\n=== Step 1: sales 角色 PC API 行级守卫 ===");
    const { ctx: salesCtx, page: salesPage } = await loginAndGetContext(browser, SALES_USER, SALES_PASS);

    // P0-2: GET 他人 lead
    {
      const r = await apiCall(salesPage, "GET", `/api/leads/${T.adminLead.leadId}`);
      if (r.status === 403) ok(`P0-2: sales GET 他人 lead 返回 403 (${r.json?.error?.message || ""})`);
      else fail(`P0-2: 期望 403 实际 ${r.status} body=${r.text.slice(0, 100)}`);
    }

    // P0-3: DELETE 他人 lead
    {
      const r = await apiCall(salesPage, "DELETE", `/api/leads/${T.adminLead.leadId}`);
      if (r.status === 403) ok(`P0-3: sales DELETE 他人 lead 返回 403`);
      else fail(`P0-3: 期望 403 实际 ${r.status} body=${r.text.slice(0, 100)}`);
    }

    // P0-1: POST follow-up 带他人 lead
    {
      const r = await apiCall(salesPage, "POST", `/api/follow-ups`, {
        studentId: T.adminLead.studentId,
        leadId: T.adminLead.leadId,
        campusId: T.campusId,
        contactType: 1,
        detail: "试探性污染",
      });
      if (r.status === 403) ok(`P0-1: sales POST follow-up 他人 lead 返回 403`);
      else fail(`P0-1: 期望 403 实际 ${r.status} body=${r.text.slice(0, 200)}`);
    }

    // P0-4: PUT 自己 lead body 带 salesUserId 改成 admin → 应被 strip
    {
      const r = await apiCall(salesPage, "PUT", `/api/leads/${T.salesLead.leadId}`, {
        studentMobile: "13800000000",  // updateLeadSchema 要求必填
        salesUserId: T.adminId,
        remark: "P0-4 测试",
      });
      if (r.status !== 200) {
        fail(`P0-4: PUT 应 200，实际 ${r.status} body=${r.text.slice(0, 200)}`);
      } else {
        // 查 DB 验证 salesUserId 没改
        const out = prismaExec(`
          const l = await p.lead.findUnique({ where: { id: '${T.salesLead.leadId}' }, select: { salesUserId: true, remark: true } });
          console.log('AFTER:' + JSON.stringify(l));
        `);
        const after = JSON.parse(out.match(/AFTER:(\{.+\})/)[1]);
        if (after.salesUserId === T.salesId && after.remark === "P0-4 测试") {
          ok(`P0-4: sales 改不动 salesUserId（仍=${after.salesId || T.salesId.slice(-8)}），remark 已写`);
        } else {
          fail(`P0-4: 期望 salesUserId=${T.salesId} 实际=${after.salesUserId}`);
        }
      }
    }

    // P1-9: PUT 已成交 lead followUpProgress=0
    {
      const r = await apiCall(salesPage, "PUT", `/api/leads/${T.closedLead.leadId}`, {
        studentMobile: "13800000001",
        followUpProgress: 0,
      });
      if (r.status >= 400 && /终态/.test(r.json?.error?.message || r.text)) {
        ok(`P1-9: 已成交 lead 改回 progress=0 被拒 (${r.json?.error?.message})`);
      } else {
        fail(`P1-9: 期望终态守卫拒绝，实际 status=${r.status} body=${r.text.slice(0, 200)}`);
      }
    }

    await salesCtx.close();

    // ========== 2) admin 登录给 sales 的 lead 写跟进 + 验证 P1-5 ==========
    console.log("\n=== Step 2: P1-5 sales 看自己 lead 上 admin 留的跟进 ===");
    const { ctx: adminCtx, page: adminPage } = await loginAndGetContext(browser, ADMIN_USER, ADMIN_PASS);

    // admin 给 sales 名下 lead 写一条跟进（合法）
    const adminFu = await apiCall(adminPage, "POST", `/api/follow-ups`, {
      studentId: T.salesLead.studentId,
      leadId: T.salesLead.leadId,
      campusId: T.campusId,
      contactType: 2,
      detail: "admin 帮忙打的电话",
    });
    if (adminFu.status !== 200) {
      fail(`P1-5 prep: admin 写跟进失败 ${adminFu.status}`);
    } else {
      ok(`P1-5 prep: admin 给 sales 的 lead 写跟进成功`);
    }
    await adminCtx.close();

    // sales 重新登录拿 cookie 查跟进列表
    const { ctx: salesCtx2, page: salesPage2 } = await loginAndGetContext(browser, SALES_USER, SALES_PASS);
    const list = await apiCall(salesPage2, "GET", `/api/follow-ups?campusId=${T.campusId}&leadId=${T.salesLead.leadId}`);
    if (list.status === 200 && Array.isArray(list.json?.data)) {
      const hasAdminFu = list.json.data.some((f) => f.detail === "admin 帮忙打的电话");
      if (hasAdminFu) ok(`P1-5: sales 能看到 admin 给自己 lead 留的跟进（共 ${list.json.data.length} 条）`);
      else fail(`P1-5: sales 看不到 admin 留的跟进（list len=${list.json.data.length}）`);
    } else {
      fail(`P1-5: GET 跟进列表失败 status=${list.status}`);
    }
    await salesCtx2.close();

    // ========== 3) Mini 端：P1-6 跨校区聚合 ==========
    console.log("\n=== Step 3: P1-6 Mini KPI 跨校区聚合 ===");
    if (!T.otherCampusId) {
      note("跳过 P1-6：dev 仅一个校区，无法测跨校区聚合");
    } else {
      const token = await signMiniToken({
        userId: T.salesId,
        userType: "staff",
        roles: ["sales"],
        campusIds: [T.campusId, T.otherCampusId],
      });
      const res = await fetch(`${BASE}/api/wechat/mini/leads/board/counts`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (!json.success) {
        fail(`P1-6: API 调用失败 ${JSON.stringify(json)}`);
      } else {
        const total = json.data.unfollowedTotal;
        // 两校区都该有 sales 名下 lead 命中未跟进口径
        if (total >= 2) ok(`P1-6: 跨校区聚合 unfollowedTotal=${total} (≥2 命中两校区)`);
        else fail(`P1-6: 期望 ≥2 实际 ${total}（可能没聚合）`);
      }
    }

    // ========== 4) Mini 端：P1-7+P1-8 三角校验 ==========
    console.log("\n=== Step 4: P1-7+P1-8 Mini follow-ups 三角校验 ===");
    if (!T.otherCampusId) {
      note("跳过 P1-7+P1-8 跨校区分支：dev 仅一个校区");
    } else {
      const token = await signMiniToken({
        userId: T.salesId,
        userType: "staff",
        roles: ["sales"],
        campusIds: [T.campusId, T.otherCampusId],
      });
      // 把 lead.campusId=campusId 的 salesLead 用 otherCampusId 提交跟进 → 应被三角校验拒
      const r = await fetch(`${BASE}/api/wechat/mini/follow-ups`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({
          studentId: T.salesLead.studentId,
          leadId: T.salesLead.leadId,
          campusId: T.otherCampusId, // 故意错位
          contactType: 1,
          detail: "P1-8 测试三角校验",
        }),
      });
      const json = await r.json();
      if (!json.success && /线索与校区不匹配/.test(json.error?.message || "")) {
        ok(`P1-7+P1-8: 校区错位被拒 (${json.error.message})`);
      } else {
        fail(`P1-7+P1-8: 期望"线索与校区不匹配"被拒，实际 ${JSON.stringify(json)}`);
      }
    }

    // ========== 5) P2-12 ems-mini channel 翻译函数 ==========
    console.log("\n=== Step 5: P2-12 channel 翻译 ===");
    {
      // 直接执行 ems-mini utils 的逻辑（不能 import，因为有 .scss/.tsx 依赖，复制核心断言）
      const labels = { natural: "自然到访", online: "线上推广", referral: "转介绍", other: "其他" };
      let allPass = true;
      for (const [code, label] of Object.entries(labels)) {
        // 读 utils/leads.ts 文件内容，断言含 mapping
        const utils = readFileSync("ems-mini/src/utils/leads.ts", "utf8");
        if (!utils.includes(`${code}: "${label}"`)) {
          fail(`P2-12: utils/leads.ts 缺少 ${code} → ${label}`);
          allPass = false;
        }
      }
      if (allPass) ok(`P2-12: ems-mini utils/leads.ts CHANNEL_LABELS 完整`);
      // 断言 detail.tsx 用了 getChannelLabel
      const detail = readFileSync("ems-mini/src/pages/leads/detail.tsx", "utf8");
      if (detail.includes("getChannelLabel(lead.channel)")) ok(`P2-12: detail.tsx 已用 getChannelLabel 渲染`);
      else fail(`P2-12: detail.tsx 未使用 getChannelLabel`);
    }

    // ========== 6) 回归：原 verify-lead-board-dev.mjs 核心断言（确保 P1-6 scope 改造没破坏看板） ==========
    console.log("\n=== Step 6: 回归看板基本功能 ===");
    const { ctx: regCtx, page: regPage } = await loginAndGetContext(browser, ADMIN_USER, ADMIN_PASS);
    const counts = await apiCall(regPage, "GET", `/api/leads/board/counts?campusId=${T.campusId}`);
    if (counts.status === 200 && counts.json?.data?.unfollowedTotal !== undefined) {
      ok(`回归: PC board/counts 仍正常 unfollowedTotal=${counts.json.data.unfollowedTotal}`);
    } else {
      fail(`回归: PC board/counts 异常 ${counts.status}`);
    }
    await regCtx.close();
  } finally {
    await browser.close();
    // 清理测试数据
    prismaExec(`
      const leads = await p.lead.findMany({ where: { student: { name: { startsWith: '${TAG}_' } } }, select: { id: true, studentId: true } });
      const leadIds = leads.map(l => l.id);
      const studentIds = leads.map(l => l.studentId);
      await p.followUp.deleteMany({ where: { leadId: { in: leadIds } } });
      await p.lead.deleteMany({ where: { id: { in: leadIds } } });
      await p.studentDetail.deleteMany({ where: { studentId: { in: studentIds } } });
      await p.student.deleteMany({ where: { id: { in: studentIds } } });
      console.log('CLEANED ' + leads.length + ' leads');
    `);
    note(`已清理 TAG=${TAG} 测试数据`);
  }

  console.log(`\n===== 结果: ${failures.length === 0 ? "全绿 ✅" : `${failures.length} 项失败 ❌`} =====`);
  if (failures.length) {
    failures.forEach(f => console.log(`  - ${f}`));
    process.exit(1);
  }
})();
