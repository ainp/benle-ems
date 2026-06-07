#!/usr/bin/env node
// 验证（prod smoke）：成员管理用户选择器部署后生效
//
// 只读契约（零写入）：simple&organizationId 字段契约（username/mobile/userCampuses）、
// keyword 搜索、HQ 校区筛选。归属守卫：用真实 HQ 在职用户（非游离）尝试授权进
// 临时 franchisee 主体 → 应被拒（写 1 行 organizations，写后即删；不触碰 HQ 现状）。
//
// 跑法：node scripts/verify-member-user-select-prod.mjs

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
// 不硬编码 prod 密码（硬编码=入库泄漏）。从 env 读取：ADMIN_PASS=*** node scripts/verify-member-user-select-prod.mjs
const ADMIN_PASS = process.env.ADMIN_PASS;
if (!ADMIN_PASS) { console.error("❌ 需设置环境变量 ADMIN_PASS（prod admin 登录密码）"); process.exit(2); }
const VPS_HOST = process.env.VPS_HOST ?? "ems.ben-le.cn";
const VPS_USER = process.env.VPS_USER ?? "deploy";
const VPS_PORT = process.env.VPS_PORT ?? "22";
const PG_USER = process.env.PG_USER ?? "ems_prod";
const PG_DB = process.env.PG_DB ?? "ems";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

function psqlRemote(sql) {
  const dockerCmd = `docker exec postgres-claude psql -U ${PG_USER} -d ${PG_DB} -t -A -c ${JSON.stringify(sql)}`;
  return execSync(`ssh -p ${VPS_PORT} ${VPS_USER}@${VPS_HOST} ${JSON.stringify(dockerCmd)}`, { encoding: "utf8" }).trim();
}

const TS = Date.now();
const TEST_ORG_ID = `t_msel_prod_${TS}`;
const TEST_ORG_CODE = `T_MSEL_${TS}`;
const userHQId = `t_user_hq_prod_${TS}`;   // 纯 hq_admin scopeRole（无 super_admin 角色），验证投影门禁不误挡
const userHQLogin = `tselhqp${TS}`;
let createdUoId = null;

// 每条 DELETE 独立容错：某条失败不能连累后面，尤其「删幽灵 hq_admin 账号」绝不能因前一条抛错被跳过。
function tryDel(sql, label) {
  try { psqlRemote(sql); }
  catch (e) { console.error(`[cleanup] ${label} 失败（请手动核查）:`, e.message); process.exitCode = 1; }
}
function cleanup() {
  if (createdUoId) tryDel(`DELETE FROM user_organizations WHERE id = '${createdUoId}'`, "删测试授权");
  // 先删 user_organizations（FK）再删 users，确保幽灵账号（admin 密码可登录）一定被清掉
  tryDel(`DELETE FROM user_organizations WHERE "userId" = '${userHQId}'`, "删临时 hq_admin 关系");
  tryDel(`DELETE FROM users WHERE id = '${userHQId}'`, "删临时 hq_admin 用户");
  tryDel(`DELETE FROM organizations WHERE id = '${TEST_ORG_ID}'`, "删临时 franchisee 主体");
  // 二次校验：确认幽灵账号真的不存在了（残留即 prod 安全隐患，立即报红）
  try {
    const left = psqlRemote(`SELECT count(*) FROM users WHERE id = '${userHQId}'`);
    if (left === "0") note("cleanup: 临时账号已彻底清除（二次校验 0 残留）");
    else { console.error(`❌ cleanup 后仍残留临时 hq_admin 账号 ${userHQId}（count=${left}），请立即手动删除！`); process.exitCode = 1; }
  } catch (e) { console.error("[cleanup] 残留校验失败:", e.message); process.exitCode = 1; }
}

(async () => {
  const hqId = psqlRemote(`SELECT id FROM organizations WHERE code = 'HQ'`);
  // 真实 HQ 在职用户（非游离：名下有挂在 HQ 的校区）+ 一个 HQ 校区
  const hqUserRow = psqlRemote(`SELECT u.id || '|' || u.nickname FROM users u WHERE u."deletedAt" IS NULL AND u.status = 1 AND EXISTS (SELECT 1 FROM user_campuses uc JOIN campuses c ON c.id = uc."campusId" WHERE uc."userId" = u.id AND c."organizationId" = '${hqId}') LIMIT 1`);
  const hqCampusId = psqlRemote(`SELECT id FROM campuses WHERE "organizationId" = '${hqId}' AND "deletedAt" IS NULL AND status = 1 LIMIT 1`);
  if (!hqId || !hqUserRow || !hqCampusId) { fail(`prod 夹具缺失：HQ=${hqId} hqUser=${hqUserRow} hqCampus=${hqCampusId}`); return; }
  const [hqUserId, hqUserNick] = hqUserRow.split("|");
  note(`prod HQ=${hqId} hqUser=${hqUserId}(${hqUserNick}) hqCampus=${hqCampusId}`);

  // ⚠️ fixture 创建必须在 try 内：临时 hq_admin 复用 admin 的 passwordHash（admin 密码即可登录），
  // 一旦 INSERT 抛错或 chromium.launch 失败而 cleanup 未跑，prod 就遗留一个「admin 密码可登录 +
  // hq_admin 投影 super_admin」的幽灵账号。把建夹具 + 浏览器全纳入 try/finally，finally 必清理。
  let browser;
  try {
    // 临时 franchisee 主体（仅 1 行，测守卫用）
    psqlRemote(`INSERT INTO organizations (id, code, name, type, status, "dataOwnership", "createdAt", "updatedAt") VALUES ('${TEST_ORG_ID}', '${TEST_ORG_CODE}', '临时验证加盟商', 'franchisee', 1, 'shared', NOW(), NOW())`);
    // 临时纯 hq_admin 用户：复用 admin 的 passwordHash（INSERT...SELECT 避 shell $ 展开损坏）+ hq_admin scopeRole（无 super_admin RBAC 角色）
    psqlRemote(`INSERT INTO users (id, username, "passwordHash", nickname, status, "mustChangePassword", "createdAt", "updatedAt") SELECT '${userHQId}', '${userHQLogin}', "passwordHash", '临时总部验证${TS}', 1, false, NOW(), NOW() FROM users WHERE username = 'admin' AND "deletedAt" IS NULL LIMIT 1`);
    psqlRemote(`INSERT INTO user_organizations (id, "userId", "organizationId", "scopeRole", "createdAt") VALUES ('t_uo_hqp_${TS}', '${userHQId}', '${hqId}', 'hq_admin', NOW())`);

    browser = await chromium.launch({ headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, ignoreHTTPSErrors: true });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
    await page.fill('input[type="password"]', ADMIN_PASS);
    await page.click('button[type="submit"]');
    await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
    const meStatus = await page.evaluate(async () => (await fetch("/api/organizations")).status);
    if (meStatus !== 200) { fail(`prod session 未就绪：${meStatus}`); return; }
    ok("prod 登录 admin");

    const getUsers = (qs) => page.evaluate(async (q) => {
      const r = await fetch(`/api/users?${q}`);
      return { status: r.status, json: await r.json() };
    }, qs);

    // ===== Case 1: simple&organizationId=HQ 字段契约（username/mobile/userCampuses） =====
    // 注：不依赖某个特定用户出现在前 N（无 keyword 时 take:100 按昵称排序），校验返回行的字段形状即可
    const c1 = await getUsers(`simple=true&organizationId=${hqId}`);
    const rows = c1.json?.data ?? [];
    const sample = rows[0];
    if (sample && typeof sample.username === "string" && "mobile" in sample && Array.isArray(sample.userCampuses)) {
      ok(`Case1 字段契约 OK（${rows.length} 候选，含 username/mobile/userCampuses，空括号 bug 已修）`);
    } else {
      fail(`Case1 字段契约失败：${JSON.stringify(sample)}`);
    }

    // ===== Case 2: keyword 搜索命中真实 HQ 用户 =====
    const kw = hqUserNick.slice(0, 2);
    const c2 = await getUsers(`simple=true&organizationId=${hqId}&keyword=${encodeURIComponent(kw)}`);
    if ((c2.json?.data ?? []).some((u) => u.id === hqUserId)) ok(`Case2 keyword「${kw}」命中 HQ 用户 ${hqUserNick}`);
    else fail(`Case2 keyword 未命中：${JSON.stringify((c2.json?.data ?? []).slice(0, 3))}`);

    // ===== Case 3: HQ 校区筛选 campusId → 返回项均含该校区 =====
    const c3 = await getUsers(`simple=true&organizationId=${hqId}&campusId=${hqCampusId}`);
    const r3 = c3.json?.data ?? [];
    if (r3.length > 0 && r3.every((u) => (u.userCampuses ?? []).some((uc) => uc.campus.id === hqCampusId))) {
      ok(`Case3 HQ 校区筛选生效（${r3.length} 人均属该校区）`);
    } else if (r3.length === 0) {
      note("Case3 该 HQ 校区无在职用户，跳过");
    } else {
      fail("Case3 ❌ 校区筛选返回了不属于该校区的用户");
    }

    // ===== Case 4: 归属守卫 — 真实 HQ 用户（非游离）授权进临时 franchisee → 拒 =====
    const c4 = await page.evaluate(async ({ userId, organizationId }) => {
      const r = await fetch("/api/user-organizations", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId, organizationId, scopeRole: "franchisee_owner" }),
      });
      return { status: r.status, json: await r.json() };
    }, { userId: hqUserId, organizationId: TEST_ORG_ID });
    if (c4.status !== 200 || !c4.json?.success) {
      ok(`Case4 归属守卫生效：拒绝 HQ 员工授权进异主体（${c4.json?.error?.message ?? "—"}）`);
    } else {
      fail("Case4 ❌ 归属守卫未部署：HQ 员工被授权进 franchisee");
      createdUoId = c4.json?.data?.id ?? null;
    }

    // ===== Case 5: 通用模式（无 organizationId）只返回 id+nickname，不泄露 username/mobile/userCampuses =====
    const c5 = await getUsers(`simple=true&roleCode=teacher`);
    const s5 = (c5.json?.data ?? [])[0];
    if (s5 && !("username" in s5) && !("mobile" in s5) && !("userCampuses" in s5)) {
      ok("Case5 通用 simple 模式仅 id+nickname（不向普通调用方泄露 PII）");
    } else {
      fail(`Case5 ❌ 通用模式泄露敏感字段：${JSON.stringify(s5)}`);
    }

    // ===== Case 6: 投影门禁不误挡 — 纯 hq_admin scopeRole（无 super_admin 角色）调成员模式 → 200 且非空 =====
    const hqCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, ignoreHTTPSErrors: true });
    const hqPage = await hqCtx.newPage();
    await hqPage.goto(`${BASE}/login`);
    await hqPage.fill('input[name="username"], input[type="text"]', userHQLogin);
    await hqPage.fill('input[type="password"]', ADMIN_PASS);
    await hqPage.click('button[type="submit"]');
    await hqPage.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
    const c6 = await hqPage.evaluate(async (orgId) => {
      const r = await fetch(`/api/users?simple=true&organizationId=${orgId}`);
      return { status: r.status, json: await r.json().catch(() => null) };
    }, hqId);
    const r6 = c6.json?.data ?? [];
    if (c6.status === 200 && r6.length > 0 && "username" in r6[0]) {
      ok(`Case6 投影门禁正确：hq_admin scopeRole（无 super_admin 角色）调成员模式 200 且看到 ${r6.length} 候选（org 级非空）`);
    } else {
      fail(`Case6 ❌ 误挡 hq_admin：status=${c6.status} 候选数=${r6.length} ${JSON.stringify(c6.json?.error ?? r6[0])}`);
    }
    // 不在此 await hqCtx.close()：context.close() 无超时，挂起会卡死 try 体让 finally/cleanup 跑不到。
    // 子 context 统一由 finally 的 browser.close()（带超时兜底）回收。

  } finally {
    // cleanup 第一优先、同步先行：它是 execSync DB 清理、不依赖 browser。browser.close 排在它后面，
    // 这样 close 即便抛错或【挂起永不返回】（浏览器僵死，try/catch 也救不了 hang）都不阻塞清幽灵账号。
    cleanup();
    // close 加超时兜底（resolve 不 reject）：超时即放弃等待让进程退出，chromium 随 node 退出被回收。
    try {
      if (browser) await Promise.race([browser.close(), new Promise((res) => setTimeout(res, 5000))]);
    } catch (e) { console.error("[browser.close]", e.message); }
  }

  if (process.exitCode === 1) console.log("\n❌ prod smoke 存在失败项");
  else console.log("\n🎉 成员管理用户选择器 prod smoke 全部通过");
})();
