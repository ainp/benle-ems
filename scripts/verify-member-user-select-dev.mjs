#!/usr/bin/env node
// 验证（dev）：成员管理用户选择器 — 归属过滤 + 游离用户 + 关键词搜索 + HQ 校区筛选 + 授权归属守卫
//
// 夹具：两个 franchisee 主体 A/B 各一校区；userB 仅挂 B 校区；userF 游离（无校区）。
// 断言候选按 org 过滤（A 看不到 B 的人、看得到游离）、keyword 三字段搜索、createUserOrganization 归属守卫。
//
// 跑法：node scripts/verify-member-user-select-dev.mjs

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = "admin";
// 不硬编码密码（dev 为 prod 完整镜像，密码即 prod 凭据，硬编码=入库泄漏）。从 env 读取：
//   ADMIN_PASS=*** node scripts/verify-member-user-select-dev.mjs
const ADMIN_PASS = process.env.ADMIN_PASS;
if (!ADMIN_PASS) { console.error("❌ 需设置环境变量 ADMIN_PASS（admin 登录密码）"); process.exit(2); }

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

function psql(sql) {
  return execSync(
    `docker exec postgres-claude psql -U ems -d ems -t -A -c ${JSON.stringify(sql)}`,
    { encoding: "utf8" }
  ).trim();
}

const TS = Date.now();
const orgAId = `t_org_a_${TS}`;
const orgBId = `t_org_b_${TS}`;
const campusAId = `t_camp_a_${TS}`;
const campusBId = `t_camp_b_${TS}`;
const userBId = `t_user_b_${TS}`;
const userFId = `t_user_f_${TS}`;
const userBName = `测试乙Bob${TS}`;
const userBLogin = `tselbob${TS}`;
const userBMobile = `1390000${String(TS).slice(-4)}`;
const userFName = `测试游离Free${TS}`;
const userFLogin = `tselfree${TS}`;
const userNPId = `t_user_np_${TS}`;      // 无 franchise:write 的普通用户（教师），测越权门禁
const userNPLogin = `tselnp${TS}`;
const userHQId = `t_user_hq_${TS}`;      // 纯 hq_admin scopeRole（无 super_admin RBAC 角色），测投影门禁不误挡
const userHQLogin = `tselhq${TS}`;

function setupFixtures() {
  psql(`INSERT INTO organizations (id, code, name, type, status, "dataOwnership", "createdAt", "updatedAt") VALUES ('${orgAId}', 'T_A_${TS}', '测试加盟商A', 'franchisee', 1, 'shared', NOW(), NOW()), ('${orgBId}', 'T_B_${TS}', '测试加盟商B', 'franchisee', 1, 'shared', NOW(), NOW())`);
  psql(`INSERT INTO campuses (id, name, status, sort, "priceTier", city, district, "organizationId", "createdAt", "updatedAt") VALUES ('${campusAId}', '测试校区A', 1, 0, 1, '', '', '${orgAId}', NOW(), NOW()), ('${campusBId}', '测试校区B', 1, 0, 1, '', '', '${orgBId}', NOW(), NOW())`);
  // userB：仅挂 B 校区；userF：游离无校区
  psql(`INSERT INTO users (id, username, "passwordHash", nickname, mobile, status, "createdAt", "updatedAt") VALUES ('${userBId}', '${userBLogin}', 'x', '${userBName}', '${userBMobile}', 1, NOW(), NOW()), ('${userFId}', '${userFLogin}', 'x', '${userFName}', NULL, 1, NOW(), NOW())`);
  psql(`INSERT INTO user_campuses (id, "userId", "campusId", "createdAt") VALUES ('t_uc_${TS}', '${userBId}', '${campusBId}', NOW())`);
  // 临时无权用户：复用 admin 的 passwordHash（同 ADMIN_PASS 可登录）+ teacher 角色（无 franchise:write）
  // ⚠️ hash 含 $2a$12$… 经 docker exec 双引号传参会被 shell 当变量展开而损坏 → 用 INSERT...SELECT 让 hash 不出 SQL
  const teacherRoleId = psql(`SELECT id FROM roles WHERE code = 'teacher' LIMIT 1`);
  const adminExists = psql(`SELECT 1 FROM users WHERE username = 'admin' AND "deletedAt" IS NULL LIMIT 1`);
  if (teacherRoleId && adminExists) {
    psql(`INSERT INTO users (id, username, "passwordHash", nickname, status, "mustChangePassword", "createdAt", "updatedAt") SELECT '${userNPId}', '${userNPLogin}', "passwordHash", '测试无权${TS}', 1, false, NOW(), NOW() FROM users WHERE username = 'admin' AND "deletedAt" IS NULL LIMIT 1`);
    psql(`INSERT INTO user_roles (id, "userId", "roleId", "createdAt") VALUES ('t_ur_${TS}', '${userNPId}', '${teacherRoleId}', NOW())`);
    return true;
  }
  return false;
}

// 每条 DELETE 独立容错：某条失败不连累后面，确保复用 admin hash 的临时用户（可登录）一定被清掉
function tryDel(sql, label) {
  try { psql(sql); }
  catch (e) { console.error(`[cleanup] ${label} 失败（请手动核查）:`, e.message); process.exitCode = 1; }
}
function cleanup() {
  tryDel(`DELETE FROM user_organizations WHERE "userId" IN ('${userBId}','${userFId}','${userNPId}','${userHQId}')`, "删授权关系");
  tryDel(`DELETE FROM user_roles WHERE "userId" = '${userNPId}'`, "删角色关系");
  tryDel(`DELETE FROM user_campuses WHERE "userId" IN ('${userBId}','${userFId}')`, "删校区关系");
  tryDel(`DELETE FROM users WHERE id IN ('${userBId}','${userFId}','${userNPId}','${userHQId}')`, "删临时用户");
  tryDel(`DELETE FROM campuses WHERE id IN ('${campusAId}','${campusBId}')`, "删临时校区");
  tryDel(`DELETE FROM organizations WHERE id IN ('${orgAId}','${orgBId}')`, "删临时主体");
  // 二次校验：复用 admin hash 的临时账号（userNPId/userHQId）必须 0 残留
  try {
    const left = psql(`SELECT count(*) FROM users WHERE id IN ('${userNPId}','${userHQId}')`);
    if (left === "0") note("cleanup 完成（二次校验：可登录临时账号 0 残留）");
    else { console.error(`❌ cleanup 后仍残留可登录临时账号（count=${left}），请手动删除！`); process.exitCode = 1; }
  } catch (e) { console.error("[cleanup] 残留校验失败:", e.message); process.exitCode = 1; }
}

(async () => {
  // 夹具创建 + 浏览器全纳入 try/finally：临时用户复用 admin hash（admin 密码可登录），
  // 任一步抛错都必须经 finally→cleanup 清理，否则遗留可登录幽灵账号。
  let browser;
  let npReady = false;
  let hqAdminReady = false;
  let hqId, hqCampusId;
  try {
    npReady = setupFixtures();
    hqId = psql(`SELECT id FROM organizations WHERE code = 'HQ'`);
    // 纯 hq_admin scopeRole 夹具（无 super_admin RBAC 角色）——验证投影门禁不误挡总部运营总监
    if (hqId && psql(`SELECT 1 FROM users WHERE username = 'admin' AND "deletedAt" IS NULL LIMIT 1`)) {
      psql(`INSERT INTO users (id, username, "passwordHash", nickname, status, "mustChangePassword", "createdAt", "updatedAt") SELECT '${userHQId}', '${userHQLogin}', "passwordHash", '测试总部${TS}', 1, false, NOW(), NOW() FROM users WHERE username = 'admin' AND "deletedAt" IS NULL LIMIT 1`);
      psql(`INSERT INTO user_organizations (id, "userId", "organizationId", "scopeRole", "createdAt") VALUES ('t_uo_hq_${TS}', '${userHQId}', '${hqId}', 'hq_admin', NOW())`);
      hqAdminReady = true;
    }
    hqCampusId = psql(`SELECT id FROM campuses WHERE "organizationId" = '${hqId}' AND "deletedAt" IS NULL AND status = 1 LIMIT 1`);
    note(`orgA=${orgAId} orgB=${orgBId} HQ=${hqId} hqCampus=${hqCampusId || "(无)"}`);

    browser = await chromium.launch({ headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
    await page.fill('input[type="password"]', ADMIN_PASS);
    await page.click('button[type="submit"]');
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    const meCheck = await page.evaluate(async () => (await fetch("/api/organizations")).status);
    if (meCheck !== 200) { fail(`session 未就绪：${meCheck}`); return; }
    ok(`登录 ${ADMIN_USER}`);

    const getUsers = (qs) => page.evaluate(async (q) => {
      const r = await fetch(`/api/users?${q}`);
      return { status: r.status, json: await r.json() };
    }, qs);

    // ===== Case 1: orgB 候选含 userB（归属）+ userF（游离），字段含 username/mobile =====
    const c1 = await getUsers(`simple=true&organizationId=${orgBId}`);
    const dataB = c1.json?.data ?? [];
    const rowB = dataB.find((u) => u.id === userBId);
    if (rowB && dataB.some((u) => u.id === userFId)) ok("Case1 orgB 候选含归属 userB + 游离 userF");
    else fail(`Case1 orgB 候选缺失：userB=${!!rowB} userF=${dataB.some((u)=>u.id===userFId)}`);
    if (rowB && rowB.username === userBLogin && rowB.mobile === userBMobile && Array.isArray(rowB.userCampuses)) {
      ok("Case2 simple 返回 username+mobile+userCampuses（空括号 bug 已修）");
    } else {
      fail(`Case2 字段缺失：${JSON.stringify(rowB)}`);
    }

    // ===== Case 3: orgA 候选不含 userB（跨租户隔离），含 userF（游离） =====
    const c3 = await getUsers(`simple=true&organizationId=${orgAId}`);
    const dataA = c3.json?.data ?? [];
    if (!dataA.some((u) => u.id === userBId)) ok("Case3 跨租户隔离：orgA 候选不含 B 加盟商专属员工 userB");
    else fail("Case3 ❌ 跨租户泄露：orgA 居然能看到 userB");
    if (dataA.some((u) => u.id === userFId)) ok("Case4 orgA 候选含游离 userF（首个 owner 可授权）");
    else fail("Case4 orgA 候选应含游离 userF");

    // ===== Case 5/6/7: 关键词搜索 昵称/登录名/手机号 =====
    const byNick = await getUsers(`simple=true&organizationId=${orgBId}&keyword=${encodeURIComponent(userBName)}`);
    if ((byNick.json?.data ?? []).some((u) => u.id === userBId)) ok("Case5 关键词搜昵称命中 userB");
    else fail(`Case5 昵称搜索未命中：${JSON.stringify(byNick.json?.data)}`);
    const byLogin = await getUsers(`simple=true&organizationId=${orgBId}&keyword=${userBLogin}`);
    if ((byLogin.json?.data ?? []).some((u) => u.id === userBId)) ok("Case6 关键词搜登录名命中 userB");
    else fail("Case6 登录名搜索未命中");
    const byMobile = await getUsers(`simple=true&organizationId=${orgBId}&keyword=${userBMobile}`);
    if ((byMobile.json?.data ?? []).some((u) => u.id === userBId)) ok("Case7 关键词搜手机号命中 userB");
    else fail("Case7 手机号搜索未命中");
    // 关键词不匹配项应被过滤（userF 无此手机号 → 不出现）
    if (!(byMobile.json?.data ?? []).some((u) => u.id === userFId)) ok("Case8 关键词过滤生效（userF 不在手机号结果里）");
    else fail("Case8 关键词过滤失效");

    // ===== Case 9: 授权归属守卫 — userB（仅属 B）授权进 orgA → 拒 =====
    const c9 = await page.evaluate(async ({ userId, organizationId }) => {
      const r = await fetch("/api/user-organizations", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId, organizationId, scopeRole: "franchisee_owner" }),
      });
      return { status: r.status, json: await r.json() };
    }, { userId: userBId, organizationId: orgAId });
    if (c9.status !== 200 || !c9.json?.success) {
      ok(`Case9 归属守卫：拒绝把 B 的员工授权进 A（${c9.json?.error?.message ?? "—"}）`);
    } else {
      fail("Case9 ❌ 归属守卫失效：B 的员工被授权进 A");
      psql(`DELETE FROM user_organizations WHERE id = '${c9.json.data.id}'`);
    }

    // ===== Case 10: 游离 userF 授权进 orgA → 成功（鸡生蛋解法） =====
    const c10 = await page.evaluate(async ({ userId, organizationId }) => {
      const r = await fetch("/api/user-organizations", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId, organizationId, scopeRole: "franchisee_owner" }),
      });
      return { status: r.status, json: await r.json() };
    }, { userId: userFId, organizationId: orgAId });
    if (c10.status === 200 && c10.json?.success) ok("Case10 游离 userF 可授权进 orgA（首个 owner 场景）");
    else fail(`Case10 游离用户授权应成功：${JSON.stringify(c10)}`);

    // ===== Case 11: HQ 校区筛选（campusId 参数）—— 返回项均含该校区 =====
    if (hqCampusId) {
      const c11 = await getUsers(`simple=true&organizationId=${hqId}&campusId=${hqCampusId}`);
      const rows = c11.json?.data ?? [];
      const allInCampus = rows.length > 0 && rows.every((u) => (u.userCampuses ?? []).some((uc) => uc.campus.id === hqCampusId));
      if (allInCampus) ok(`Case11 HQ 校区筛选生效（${rows.length} 人均属该校区）`);
      else if (rows.length === 0) note("Case11 该 HQ 校区无在职用户，跳过");
      else fail("Case11 ❌ 校区筛选返回了不属于该校区的用户");
    } else {
      note("Case11 无 HQ 校区夹具，跳过");
    }

    // ===== Case 12: 通用模式（无 organizationId）只返回 id+nickname，不泄露 username/mobile/userCampuses =====
    const c12 = await getUsers(`simple=true&roleCode=teacher`);
    const sample = (c12.json?.data ?? [])[0];
    if (sample && !("username" in sample) && !("mobile" in sample) && !("userCampuses" in sample)) {
      ok("Case12 通用 simple 模式仅 id+nickname（不向普通调用方泄露 PII）");
    } else {
      fail(`Case12 ❌ 通用模式泄露敏感字段：${JSON.stringify(sample)}`);
    }

    // ===== Case 13: 越权门禁 — 无 franchise:write 的用户调成员管理模式 → 403 =====
    if (npReady) {
      const npCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const npPage = await npCtx.newPage();
      await npPage.goto(`${BASE}/login`);
      await npPage.fill('input[name="username"], input[type="text"]', userNPLogin);
      await npPage.fill('input[type="password"]', ADMIN_PASS);
      await npPage.click('button[type="submit"]');
      await npPage.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
      const c13 = await npPage.evaluate(async (orgId) => {
        const r = await fetch(`/api/users?simple=true&organizationId=${orgId}`);
        return { status: r.status, json: await r.json().catch(() => null) };
      }, orgBId);
      // 也确认该用户仍能用通用 simple（教师选择器场景不受影响）
      const c13b = await npPage.evaluate(async () => {
        const r = await fetch(`/api/users?simple=true&roleCode=teacher`);
        return { status: r.status };
      });
      if (c13.status === 403) ok(`Case13 越权门禁：teacher 调成员管理模式被拒 403（${c13.json?.error?.message ?? "—"}）`);
      else fail(`Case13 ❌ 应 403，实际 ${c13.status}：${JSON.stringify(c13.json)}`);
      if (c13b.status === 200) ok("Case14 teacher 仍可用通用 simple 选择器（无回归）");
      else fail(`Case14 ❌ 通用 simple 对 teacher 回归：${c13b.status}`);
      // 不在此 await npCtx.close()：context.close() 无超时，挂起会卡死 try 体让 finally/cleanup 跑不到。
      // 子 context 统一由 finally 的 browser.close()（带超时兜底）回收。
    } else {
      note("Case13/14 临时无权用户夹具缺失（admin hash/teacher role 未取到），跳过");
    }

    // ===== Case 15: 投影门禁不误挡 — 纯 hq_admin scopeRole（无 super_admin 角色）调成员管理模式 → 200 =====
    if (hqAdminReady) {
      const hqCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const hqPage = await hqCtx.newPage();
      await hqPage.goto(`${BASE}/login`);
      await hqPage.fill('input[name="username"], input[type="text"]', userHQLogin);
      await hqPage.fill('input[type="password"]', ADMIN_PASS);
      await hqPage.click('button[type="submit"]');
      await hqPage.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
      const c15 = await hqPage.evaluate(async (orgId) => {
        const r = await fetch(`/api/users?simple=true&organizationId=${orgId}`);
        return { status: r.status, json: await r.json().catch(() => null) };
      }, hqId);
      const r15 = c15.json?.data ?? [];
      // 不仅要 200，还要真能看到 org 级候选（验证校区范围过滤在成员模式下被正确豁免，非空且含敏感字段）
      if (c15.status === 200 && r15.length > 0 && "username" in r15[0]) {
        ok(`Case15 投影门禁正确：hq_admin scopeRole（无 super_admin 角色、无校区）调成员模式通过 200 且看到 ${r15.length} 候选（org 级，非空）`);
      } else {
        fail(`Case15 ❌ 误挡 hq_admin：status=${c15.status} 候选数=${r15.length} ${JSON.stringify(c15.json?.error ?? r15[0])}`);
      }
      // 子 context 不在此 await close（无超时会挂死 try 体）；由 finally 的 browser.close() 统一回收。
    } else {
      note("Case15 hq_admin 夹具缺失，跳过");
    }

  } finally {
    // cleanup 第一优先、同步先行：它是 execSync DB 清理、不依赖 browser。browser.close 排在它后面，
    // 这样 close 即便抛错或【挂起永不返回】（浏览器僵死，try/catch 也救不了 hang）都不阻塞清幽灵账号。
    cleanup();
    // close 加超时兜底（resolve 不 reject）：超时即放弃等待让进程退出，chromium 随 node 退出被回收。
    try {
      if (browser) await Promise.race([browser.close(), new Promise((res) => setTimeout(res, 5000))]);
    } catch (e) { console.error("[browser.close]", e.message); }
  }

  if (process.exitCode === 1) console.log("\n❌ 存在失败项");
  else console.log("\n🎉 成员管理用户选择器 dev 全部断言通过");
})();
