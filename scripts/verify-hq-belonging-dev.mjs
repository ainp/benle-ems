#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// 总部机构归属正名 验证（dev）：
//   1. 列表 API 返回 userOrganizations（截图用户杨乐盈隶属总部）
//   2. 新增表单「隶属总部」入口：POST + hqScopeRole=hq_admin → 挂 UserOrganization{HQ}
//   3. 降级收回：PUT 把总部超管改成 sales → UserOrganization{HQ} 自动收回（防残留越权）
//   4. 创建守卫：非法 hqScopeRole 值 / 非超管主角色 + hq_admin 均被拒（防错位提权账号）
//   5. DB 终态 + 清理测试号
// 跑法：node scripts/verify-hq-belonging-dev.mjs
import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();
const TEST_USERNAME = "verify_hq_belong_zzz";
const EVIL_USERNAMES = ["verify_hq_evil_zzz", "verify_hq_mismatch_zzz", "verify_hq_fin_zzz"];
const JESSIE = "13672752360"; // 截图红框总部员工（杨乐盈Jessie）

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

function psql(sql) {
  return execSync(`docker exec postgres-claude psql -U ems -d ems -t -A -c ${JSON.stringify(sql)}`, { encoding: "utf8" }).trim();
}
function cleanup() {
  const names = [TEST_USERNAME, ...EVIL_USERNAMES].map((n) => `'${n}'`).join(",");
  psql(`DELETE FROM user_organizations WHERE "userId" IN (SELECT id FROM users WHERE username IN (${names}))`);
  psql(`DELETE FROM user_roles WHERE "userId" IN (SELECT id FROM users WHERE username IN (${names}))`);
  psql(`DELETE FROM user_campuses WHERE "userId" IN (SELECT id FROM users WHERE username IN (${names}))`);
  psql(`DELETE FROM users WHERE username IN (${names})`);
}
function hqOrgCount(username) {
  return psql(`SELECT count(*) FROM user_organizations uo JOIN organizations o ON o.id=uo."organizationId" JOIN users u ON u.id=uo."userId" WHERE u.username='${username}' AND o.code='HQ'`);
}

(async () => {
  cleanup(); // 预清理残留

  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  if ((await page.evaluate(async () => (await fetch("/api/roles")).status)) !== 200) {
    fail("session 未就绪"); await browser.close(); return;
  }
  ok("登录 admin");

  // ===== Step 1: 列表 API 返回 userOrganizations，截图总部员工隶属 HQ =====
  const jessie = (await page.evaluate(async (kw) => (await (await fetch(`/api/users?keyword=${kw}&pageSize=5`)).json())?.data, JESSIE))
    ?.find((u) => u.username === JESSIE);
  if (!jessie || !Array.isArray(jessie.userOrganizations)) fail("列表 API 未返回 userOrganizations 字段");
  else if (!jessie.userOrganizations.some((uo) => uo.organization?.code === "HQ")) fail(`杨乐盈未隶属总部：${JSON.stringify(jessie.userOrganizations)}`);
  else ok(`Step1 杨乐盈 隶属总部(HQ) + 角色=${jessie.userRoles.map((r) => r.role.code).join(",")}（列表显示「总部」徽标）`);

  // ===== Step 2: 取 role id（super_admin / sales）+ 一个真实 campusId =====
  const roles = (await page.evaluate(async () => (await fetch("/api/roles")).json()))?.data ?? [];
  const superRoleId = roles.find((r) => r.code === "super_admin")?.id;
  const salesRoleId = roles.find((r) => r.code === "sales")?.id;
  const campuses = (await page.evaluate(async () => (await fetch("/api/campuses?simple=true")).json()))?.data ?? [];
  const realCampusId = campuses[0]?.id;
  if (!superRoleId || !salesRoleId || !realCampusId) { fail(`前置数据缺失 super=${!!superRoleId} sales=${!!salesRoleId} campus=${!!realCampusId}`); await browser.close(); return; }

  // ===== Step 3: 新增「隶属总部」→ POST + hqScopeRole=hq_admin（超管角色，合法）=====
  const create = await page.evaluate(async ({ username, roleId }) => {
    const r = await fetch("/api/users", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ nickname: "总部归属验证号", username, password: "Test_Dummy_123", roleIds: [roleId], campusIds: [], hqScopeRole: "hq_admin" }) });
    return { status: r.status, json: await r.json() };
  }, { username: TEST_USERNAME, roleId: superRoleId });
  if (create.status !== 200 || !create.json?.success) fail(`创建总部超管失败: ${JSON.stringify(create)}`);
  else ok("Step3 POST 创建总部超管成功");
  const testId = create.json?.data?.id;

  // ===== Step 4: DB —— 测试号挂 UserOrg{HQ,hq_admin} + super_admin role =====
  if (psql(`SELECT uo."scopeRole" FROM user_organizations uo JOIN organizations o ON o.id=uo."organizationId" JOIN users u ON u.id=uo."userId" WHERE u.username='${TEST_USERNAME}' AND o.code='HQ'`) !== "hq_admin") fail("Step4 测试号未挂 HQ/hq_admin");
  else ok("Step4 DB 测试号挂 UserOrganization{HQ, hq_admin}");
  if (psql(`SELECT r.code FROM user_roles ur JOIN roles r ON r.id=ur."roleId" JOIN users u ON u.id=ur."userId" WHERE u.username='${TEST_USERNAME}'`) !== "super_admin") fail("Step4 测试号角色非 super_admin");
  else ok("Step4 DB 测试号角色=super_admin");

  // ===== Step 5: 列表显示隶属总部（UI 显示「总部」）=====
  const t = await page.evaluate(async (kw) => (await (await fetch(`/api/users?keyword=${kw}&pageSize=5`)).json())?.data?.find((u) => u.username === kw), TEST_USERNAME);
  if (t?.userOrganizations?.some((uo) => uo.organization?.code === "HQ")) ok("Step5 列表 API 测试号隶属总部（UI 显示「总部」）");
  else fail(`Step5 列表测试号未显示隶属总部`);

  // ===== Step 6: 降级收回 —— PUT 改成 sales（+真实校区）→ UserOrg{HQ} 自动收回 =====
  const demote = await page.evaluate(async ({ id, roleId, campusId }) => {
    const r = await fetch("/api/users", { method: "PUT", headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, roleIds: [roleId], campusIds: [campusId] }) });
    return { status: r.status, json: await r.json() };
  }, { id: testId, roleId: salesRoleId, campusId: realCampusId });
  if (!demote.json?.success) fail(`Step6 PUT 降级调用失败: ${JSON.stringify(demote)}`);
  else if (hqOrgCount(TEST_USERNAME) !== "0") fail(`Step6 降级后 UserOrg{HQ} 未收回（残留 ${hqOrgCount(TEST_USERNAME)}）→ 错位越权账号`);
  else ok("Step6 降级为 sales 后 UserOrg{HQ} 自动收回（防残留越权）");

  // ===== Step 7: 创建守卫A —— 非法 hqScopeRole 值被拒 =====
  const evil = await page.evaluate(async ({ roleId }) => {
    const r = await fetch("/api/users", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ nickname: "非法值", username: "verify_hq_evil_zzz", roleIds: [roleId], campusIds: [], hqScopeRole: "evil_role" }) });
    return await r.json();
  }, { roleId: superRoleId });
  if (evil?.success) fail("Step7 非法 hqScopeRole 竟创建成功");
  else ok(`Step7 非法 hqScopeRole 值被拒（${evil?.error?.code}）`);

  // ===== Step 8: 创建守卫B —— 非超管主角色 + hq_admin 被拒（核心提权防线）=====
  // 带 password + campusId，确保越过「缺密码 / 缺校区」前置校验，真正命中角色匹配守卫（防假阳性）。
  const mismatch = await page.evaluate(async ({ roleId, campusId }) => {
    const r = await fetch("/api/users", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ nickname: "错位提权号", username: "verify_hq_mismatch_zzz", password: "Test_Dummy_123", roleIds: [roleId], campusIds: [campusId], hqScopeRole: "hq_admin" }) });
    return { json: await r.json() };
  }, { roleId: salesRoleId, campusId: realCampusId });
  const mismatchMsg = mismatch.json?.error?.message ?? "";
  if (mismatch.json?.success) fail("Step8 sales 主角色 + hq_admin 竟创建成功 → 错位提权账号未拦住");
  else if (!/仅可配角色/.test(mismatchMsg)) fail(`Step8 被拒但非 service 角色守卫所拦（疑假阳性）: ${mismatchMsg}`);
  else ok(`Step8 非超管 + hq_admin 被 service 角色守卫拒绝：「${mismatchMsg}」`);

  // ===== Step 9: service 兜底另一分支 —— hq_finance + sales（白名单内值、角色不匹配，经路由放行后被 service 守卫拦）=====
  const finMismatch = await page.evaluate(async ({ roleId, campusId }) => {
    const r = await fetch("/api/users", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ nickname: "财务错位号", username: "verify_hq_fin_zzz", password: "Test_Dummy_123", roleIds: [roleId], campusIds: [campusId], hqScopeRole: "hq_finance" }) });
    return { json: await r.json() };
  }, { roleId: salesRoleId, campusId: realCampusId });
  const finMsg = finMismatch.json?.error?.message ?? "";
  if (finMismatch.json?.success) fail("Step9 sales + hq_finance 竟创建成功");
  else if (!/仅可配角色/.test(finMsg)) fail(`Step9 被拒但非 service 角色守卫所拦: ${finMsg}`);
  else ok(`Step9 hq_finance + 非财务角色被 service 守卫拒绝：「${finMsg}」`);

  // ===== 清理 =====
  cleanup();
  const leftover = psql(`SELECT count(*) FROM users WHERE username IN ('${TEST_USERNAME}','verify_hq_evil_zzz','verify_hq_mismatch_zzz')`);
  if (leftover !== "0") fail(`清理残留 ${leftover} 个测试号`);
  else ok("测试号已清理");

  await browser.close();
  if (process.exitCode === 1) console.log("\n❌ 存在失败项");
  else console.log("\n🎉 总部机构归属正名 dev 全部断言通过（含提权防线）");
})();
