#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// 离职清理机构成员身份 验证（dev）：
//   A 根因：offboard 离职 → 自动撤销该用户全部 UserOrganization（不再残留为成员 + 不带 hq_* 提权）
//   B 兜底：已离职用户（历史残留 UserOrg）不出现在成员列表 listUserOrganizations
// 跑法：node scripts/verify-offboard-userorg-dev.mjs
import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";
const T1 = "verify_offb_t1_zzz"; // 走 offboard 流程
const T2 = "verify_offb_t2_zzz"; // 模拟历史残留（直接置 deletedAt）

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

function psql(sql) {
  return execSync(`docker exec postgres-claude psql -U ems -d ems -t -A -c ${JSON.stringify(sql)}`, { encoding: "utf8" }).trim();
}
function cleanup() {
  const names = [T1, T2].map((n) => `'${n}'`).join(",");
  psql(`DELETE FROM user_organizations WHERE "userId" IN (SELECT id FROM users WHERE username IN (${names}))`);
  psql(`DELETE FROM user_roles WHERE "userId" IN (SELECT id FROM users WHERE username IN (${names}))`);
  psql(`DELETE FROM user_campuses WHERE "userId" IN (SELECT id FROM users WHERE username IN (${names}))`);
  psql(`DELETE FROM user_transfers WHERE "fromUserId" IN (SELECT id FROM users WHERE username IN (${names}))`);
  psql(`DELETE FROM users WHERE username IN (${names})`);
}
const uoCount = (uname) => psql(`SELECT count(*) FROM user_organizations uo JOIN users u ON u.id=uo."userId" WHERE u.username='${uname}'`);
const deletedFlag = (uname) => psql(`SELECT ("deletedAt" IS NOT NULL)::text FROM users WHERE username='${uname}'`);

(async () => {
  const HQ = psql(`SELECT id FROM organizations WHERE code='HQ' LIMIT 1`);
  if (!HQ) { fail("缺 HQ org"); return; }
  cleanup();

  const browser = await chromium.launch({ headless: true });
  const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', "admin");
  await page.fill('input[type="password"]', adminPass());
  await page.click('button[type="submit"]');
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  if ((await page.evaluate(async () => (await fetch("/api/roles")).status)) !== 200) { fail("session 未就绪"); await browser.close(); return; }
  ok("登录 admin");

  const roles = (await page.evaluate(async () => (await fetch("/api/roles")).json()))?.data ?? [];
  const superRoleId = roles.find((r) => r.code === "super_admin")?.id;
  if (!superRoleId) { fail("缺 super_admin role"); await browser.close(); return; }

  const createHqAdmin = (username) => page.evaluate(async ({ username, roleId }) => {
    const r = await fetch("/api/users", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ nickname: "离职清理测试", username, password: "Test_Dummy_123", roleIds: [roleId], campusIds: [], hqScopeRole: "hq_admin" }) });
    return r.json();
  }, { username, roleId: superRoleId });

  // ===== A 根因：offboard 清理 =====
  const c1 = await createHqAdmin(T1);
  const t1id = c1?.data?.id;
  if (!c1?.success || !t1id) { fail(`建 T1 失败: ${JSON.stringify(c1?.error)}`); }
  else if (uoCount(T1) !== "1") fail(`T1 应挂 1 条 UserOrg，实际 ${uoCount(T1)}`);
  else ok("A1 建测试总部超管 T1（挂 hq_admin）");

  if (t1id) {
    const off = await page.evaluate(async (id) => {
      const r = await fetch(`/api/users/${id}/transfer`, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "offboard", mode: "disable_only" }) });
      return { status: r.status, json: await r.json() };
    }, t1id);
    if (!off.json?.success) fail(`A2 offboard 调用失败: ${JSON.stringify(off.json?.error ?? off.status)}`);
    else if (deletedFlag(T1) !== "true") fail("A2 offboard 后 deletedAt 未设置");
    else if (uoCount(T1) !== "0") fail(`A2 offboard 后 UserOrg 未清（残留 ${uoCount(T1)}）→ 离职账号仍带 hq_admin`);
    else ok("A2 offboard 离职 → deletedAt 设置 + UserOrg 自动清空（根因修复）");
  }

  // ===== B 兜底：已离职用户不出现在成员列表 =====
  const c2 = await createHqAdmin(T2);
  if (!c2?.success) fail(`建 T2 失败: ${JSON.stringify(c2?.error)}`);
  else if (uoCount(T2) !== "1") fail(`T2 应挂 1 条 UserOrg，实际 ${uoCount(T2)}`);
  else ok("B1 建测试总部超管 T2（挂 hq_admin）");
  // 模拟「历史残留」：直接置 deletedAt（绕过 offboard，UserOrg 仍在）
  psql(`UPDATE users SET "deletedAt"=now() WHERE username='${T2}'`);
  if (uoCount(T2) !== "1") fail("B2 前置：T2 应仍有残留 UserOrg");
  const inList = await page.evaluate(async ({ hq, uname }) => {
    const j = await (await fetch(`/api/user-organizations?organizationId=${hq}`)).json();
    return (j?.data ?? []).some((m) => m.user?.username === uname);
  }, { hq: HQ, uname: T2 });
  if (inList) fail("B2 已离职用户（残留 UserOrg）仍出现在成员列表 → 过滤未生效");
  else ok("B2 已离职用户（残留 UserOrg）不出现在成员列表（兜底过滤生效）");

  cleanup();
  const leftover = psql(`SELECT count(*) FROM users WHERE username IN ('${T1}','${T2}')`);
  if (leftover !== "0") fail(`清理残留 ${leftover}`);
  else ok("测试号已清理");

  await browser.close();
  if (process.exitCode === 1) console.log("\n❌ 存在失败项");
  else console.log("\n🎉 离职清理机构成员身份 dev 全部断言通过");
})();
