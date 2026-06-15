#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// 编辑用户弹窗补齐「隶属总部」验证（dev）—— 聚焦 PUT/编辑路径（新增路径已由 verify-hq-belonging-dev.mjs 覆盖）：
//   1. 编辑态「挂总部」：纯超管(无 HQ) → PUT hqScopeRole=hq_admin → DB 挂 UserOrg{HQ,hq_admin}
//   2. 编辑态「收回」：PUT hqScopeRole=null → DB UserOrg{HQ} 清零（取消勾选语义）
//   3. 列表 API 回显：挂总部后 userOrganizations 含 HQ（编辑弹窗据此回显勾选）
//   4. 幂等：再次 PUT hqScopeRole=null（已无 HQ）不报错，仍为 0
//   5. PUT 守卫A：roleIds=[sales] + hqScopeRole=hq_admin → service 角色匹配守卫拒绝（防错位提权）
//   6. PUT 守卫B：hqScopeRole 非法值 → 路由 VALIDATION_ERROR
//   7. 清理测试号
// 跑法：node scripts/verify-hq-belonging-edit-dev.mjs
import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();
const TEST_USERNAME = "verify_hq_edit_zzz";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

function psql(sql) {
  return execSync(`docker exec postgres-claude psql -U ems -d ems -t -A -c ${JSON.stringify(sql)}`, { encoding: "utf8" }).trim();
}
function cleanup() {
  const n = `'${TEST_USERNAME}'`;
  psql(`DELETE FROM user_organizations WHERE "userId" IN (SELECT id FROM users WHERE username IN (${n}))`);
  psql(`DELETE FROM user_roles WHERE "userId" IN (SELECT id FROM users WHERE username IN (${n}))`);
  psql(`DELETE FROM user_campuses WHERE "userId" IN (SELECT id FROM users WHERE username IN (${n}))`);
  psql(`DELETE FROM users WHERE username IN (${n})`);
}
function hqOrgCount() {
  return psql(`SELECT count(*) FROM user_organizations uo JOIN organizations o ON o.id=uo."organizationId" JOIN users u ON u.id=uo."userId" WHERE u.username='${TEST_USERNAME}' AND o.code='HQ'`);
}
function hqScopeRole() {
  return psql(`SELECT uo."scopeRole" FROM user_organizations uo JOIN organizations o ON o.id=uo."organizationId" JOIN users u ON u.id=uo."userId" WHERE u.username='${TEST_USERNAME}' AND o.code='HQ'`);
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

  // 前置：取 super_admin / sales role id + 一个真实 campusId
  const roles = (await page.evaluate(async () => (await fetch("/api/roles")).json()))?.data ?? [];
  const superRoleId = roles.find((r) => r.code === "super_admin")?.id;
  const salesRoleId = roles.find((r) => r.code === "sales")?.id;
  const campuses = (await page.evaluate(async () => (await fetch("/api/campuses?simple=true")).json()))?.data ?? [];
  const realCampusId = campuses[0]?.id;
  if (!superRoleId || !salesRoleId || !realCampusId) { fail(`前置数据缺失 super=${!!superRoleId} sales=${!!salesRoleId} campus=${!!realCampusId}`); await browser.close(); return; }

  // 起点：创建一个【纯超管、不隶属总部】的测试号（POST 不带 hqScopeRole）
  const create = await page.evaluate(async ({ username, roleId }) => {
    const r = await fetch("/api/users", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ nickname: "编辑隶属总部验证号", username, password: "Test_Dummy_123", roleIds: [roleId], campusIds: [] }) });
    return { status: r.status, json: await r.json() };
  }, { username: TEST_USERNAME, roleId: superRoleId });
  if (!create.json?.success) { fail(`前置创建纯超管失败: ${JSON.stringify(create)}`); cleanup(); await browser.close(); return; }
  const testId = create.json.data.id;
  if (hqOrgCount() !== "0") fail("前置：纯超管起点竟已隶属总部");
  else ok("前置 纯超管测试号已建（不隶属总部）");

  const put = (body) => page.evaluate(async (b) => {
    const r = await fetch("/api/users", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
    return { status: r.status, json: await r.json() };
  }, body);

  // ===== Step 1: 编辑态「挂总部」 =====
  const addHq = await put({ id: testId, roleIds: [superRoleId], campusIds: [], hqScopeRole: "hq_admin" });
  if (!addHq.json?.success) fail(`Step1 PUT 挂总部调用失败: ${JSON.stringify(addHq)}`);
  else if (hqScopeRole() !== "hq_admin") fail(`Step1 PUT 后 DB 未挂 hq_admin（实际 "${hqScopeRole()}"）`);
  else ok("Step1 编辑态 PUT hqScopeRole=hq_admin → DB 挂 UserOrg{HQ, hq_admin}");

  // ===== Step 2: 列表 API 回显（编辑弹窗据此回显勾选） =====
  const listed = await page.evaluate(async (kw) => (await (await fetch(`/api/users?keyword=${kw}&pageSize=5`)).json())?.data?.find((u) => u.username === kw), TEST_USERNAME);
  if (listed?.userOrganizations?.some((uo) => uo.organization?.code === "HQ" && uo.scopeRole === "hq_admin")) ok("Step2 列表 API 回显 userOrganizations{HQ, hq_admin}（弹窗据此勾上）");
  else fail(`Step2 列表 API 未回显 HQ 归属: ${JSON.stringify(listed?.userOrganizations)}`);

  // ===== Step 3: 编辑态「收回」（取消勾选 → null） =====
  const removeHq = await put({ id: testId, roleIds: [superRoleId], campusIds: [], hqScopeRole: null });
  if (!removeHq.json?.success) fail(`Step3 PUT 收回调用失败: ${JSON.stringify(removeHq)}`);
  else if (hqOrgCount() !== "0") fail(`Step3 PUT hqScopeRole=null 后 UserOrg{HQ} 未收回（残留 ${hqOrgCount()}）`);
  else ok("Step3 编辑态 PUT hqScopeRole=null → UserOrg{HQ} 收回（取消勾选语义）");

  // 关键校验：收回后主角色仍是 super_admin（收 HQ 不应误删角色）
  if (psql(`SELECT r.code FROM user_roles ur JOIN roles r ON r.id=ur."roleId" JOIN users u ON u.id=ur."userId" WHERE u.username='${TEST_USERNAME}'`) !== "super_admin")
    fail("Step3 收回 HQ 误伤主角色（不再是 super_admin）");
  else ok("Step3 收回 HQ 后主角色仍为 super_admin（未误伤）");

  // ===== Step 4: 幂等 —— 已无 HQ，再 PUT null 不报错且仍为 0 =====
  const idem = await put({ id: testId, roleIds: [superRoleId], campusIds: [], hqScopeRole: null });
  if (!idem.json?.success || hqOrgCount() !== "0") fail(`Step4 幂等收回失败: success=${idem.json?.success} count=${hqOrgCount()}`);
  else ok("Step4 幂等：已无 HQ 再次 PUT null 不报错，仍为 0");

  // ===== Step 5: PUT 守卫A —— roleIds=[sales] + hqScopeRole=hq_admin 被 service 角色守卫拒绝 =====
  const mismatch = await put({ id: testId, roleIds: [salesRoleId], campusIds: [realCampusId], hqScopeRole: "hq_admin" });
  const mMsg = mismatch.json?.error?.message ?? "";
  if (mismatch.json?.success) fail("Step5 sales + hq_admin 经 PUT 竟成功 → 错位提权未拦住");
  else if (!/仅可配角色/.test(mMsg)) fail(`Step5 被拒但非 service 角色守卫所拦（疑假阳性）: ${mMsg}`);
  else ok(`Step5 PUT sales + hq_admin 被 service 角色守卫拒绝：「${mMsg}」`);
  // 守卫拒绝应整体回滚：测试号角色仍是 super_admin（tx 未把它降成 sales）
  if (psql(`SELECT r.code FROM user_roles ur JOIN roles r ON r.id=ur."roleId" JOIN users u ON u.id=ur."userId" WHERE u.username='${TEST_USERNAME}'`) !== "super_admin")
    fail("Step5 守卫拒绝后事务未回滚（角色被降成 sales）");
  else ok("Step5 守卫拒绝整体回滚（角色仍 super_admin）");

  // ===== Step 6: PUT 守卫B —— 非法 hqScopeRole 值被路由拒绝 =====
  const evil = await put({ id: testId, roleIds: [superRoleId], campusIds: [], hqScopeRole: "evil_role" });
  if (evil.json?.success) fail("Step6 非法 hqScopeRole 值经 PUT 竟成功");
  else if (evil.json?.error?.code !== "VALIDATION_ERROR") fail(`Step6 非法值被拒但 code 非 VALIDATION_ERROR: ${JSON.stringify(evil.json?.error)}`);
  else ok(`Step6 PUT 非法 hqScopeRole 值被路由拒绝（${evil.json.error.code}）`);

  // ===== Step 7: 回归（Codex 复审）—— 取消勾选(null) 不得误删 hq_finance =====
  // 构造 super_admin + hq_finance（总部财务总监兼超管，「隶属总部」框据此回显为「未勾」，因为它只看 hq_admin）
  const setFin = await put({ id: testId, roleIds: [superRoleId], campusIds: [], hqScopeRole: "hq_finance" });
  if (!setFin.json?.success || hqScopeRole() !== "hq_finance") { fail(`Step7 前置：挂 hq_finance 失败: ${JSON.stringify(setFin.json)} / DB="${hqScopeRole()}"`); }
  else ok("Step7 前置 测试号挂 UserOrg{HQ, hq_finance}（总部财务身份）");
  // 模拟「改昵称后保存」：前端因 belongToHq=false（非 hq_admin）发 hqScopeRole=null
  const unrelatedSave = await put({ id: testId, nickname: "改个昵称", roleIds: [superRoleId], campusIds: [], hqScopeRole: null });
  if (!unrelatedSave.json?.success) fail(`Step7 无关编辑保存调用失败: ${JSON.stringify(unrelatedSave.json)}`);
  else if (hqScopeRole() !== "hq_finance") fail(`Step7 取消勾选(null) 误删了 hq_finance！DB="${hqScopeRole()}"（应保留 hq_finance）`);
  else ok("Step7 取消勾选(null) 仅作用 hq_admin，hq_finance 完好保留（误删 bug 已修）");

  // ===== 清理 =====
  cleanup();
  if (psql(`SELECT count(*) FROM users WHERE username='${TEST_USERNAME}'`) !== "0") fail("清理残留测试号");
  else ok("测试号已清理");

  await browser.close();
  if (process.exitCode === 1) console.log("\n❌ 存在失败项");
  else console.log("\n🎉 编辑用户「隶属总部」dev round-trip 全部断言通过");
})();
