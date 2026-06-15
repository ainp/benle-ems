#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// 加盟商候选名单「游离用户」泄漏修复 验证（dev）
//   根因：orgMembershipWhere 分支②「游离用户」只判校区，把「已绑 HQ 但零校区」的总部成员
//        （实例：总部运营总监吕金鉴）误判成游离新账号 → 泄漏进每个加盟商候选名单。
//   修复：分支② 叠加「无任何 UserOrganization 绑定」，只有真·空账号才算游离。
//   断言两条共用路径都生效：
//     A. 候选过滤 GET /api/users?simple=true&organizationId=<加盟商>
//     B. 授权硬校验 POST /api/user-organizations（绕过前端直 POST 也要拦）
//   端到端：真实吕金鉴(13603079156) 不再出现在武汉中南候选；真·游离新账号仍保留（逃生口）。
// 跑法：node scripts/verify-userorg-floating-fix-dev.mjs
import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();
const HQ_BOUND = "verify_uorg_float_hq_zzz";   // 零校区 + hq_admin UO（吕金鉴同构）
const FREE_NEW = "verify_uorg_float_free_zzz"; // 零校区 + 无任何 UO（真·游离新账号）
const LVJINJIAN = "13603079156"; // 截图里泄漏进武汉中南候选的总部运营总监吕金鉴

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

function psql(sql) {
  return execSync(`docker exec postgres-claude psql -U ems -d ems -t -A -c ${JSON.stringify(sql)}`, { encoding: "utf8" }).trim();
}
function cleanup() {
  const names = [HQ_BOUND, FREE_NEW].map((n) => `'${n}'`).join(",");
  psql(`DELETE FROM user_organizations WHERE "userId" IN (SELECT id FROM users WHERE username IN (${names}))`);
  psql(`DELETE FROM user_roles WHERE "userId" IN (SELECT id FROM users WHERE username IN (${names}))`);
  psql(`DELETE FROM user_campuses WHERE "userId" IN (SELECT id FROM users WHERE username IN (${names}))`);
  psql(`DELETE FROM users WHERE username IN (${names})`);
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

  // ===== 前置：取角色 id + 一个加盟商主体（优先武汉中南）=====
  const roles = (await page.evaluate(async () => (await fetch("/api/roles")).json()))?.data ?? [];
  const superRoleId = roles.find((r) => r.code === "super_admin")?.id;
  const salesRoleId = roles.find((r) => r.code === "sales")?.id;
  const orgs = (await page.evaluate(async () => (await fetch("/api/organizations")).json()))?.data ?? [];
  const franchise = orgs.find((o) => o.code === "WHZN")
    ?? orgs.find((o) => o.type === "franchisee" && /武汉中南/.test(o.name))
    ?? orgs.find((o) => o.type === "franchisee");
  const campuses = (await page.evaluate(async () => (await fetch("/api/campuses?simple=true")).json()))?.data ?? [];
  const realCampusId = campuses[0]?.id;
  if (!superRoleId || !salesRoleId || !franchise || !realCampusId) {
    fail(`前置缺失 super=${!!superRoleId} sales=${!!salesRoleId} franchise=${!!franchise} campus=${!!realCampusId}`); await browser.close(); return;
  }
  ok(`前置就绪：加盟商主体「${franchise.name}」(${franchise.code})`);

  // ===== 建测试号 A：零校区 + hq_admin（吕金鉴同构）=====
  const createA = await page.evaluate(async ({ username, roleId }) => {
    const r = await fetch("/api/users", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ nickname: "零校区总部超管", username, password: "Test_Dummy_123", roleIds: [roleId], campusIds: [], hqScopeRole: "hq_admin" }) });
    return { status: r.status, json: await r.json() };
  }, { username: HQ_BOUND, roleId: superRoleId });
  if (!createA.json?.success) { fail(`建 A 失败: ${JSON.stringify(createA)}`); cleanup(); await browser.close(); return; }
  const idA = createA.json.data.id;
  // 自证前提：A 确实零校区 + 挂 HQ
  if (psql(`SELECT count(*) FROM user_campuses WHERE "userId"='${idA}'`) !== "0") fail("A 前提错：应零校区");
  if (psql(`SELECT count(*) FROM user_organizations uo JOIN organizations o ON o.id=uo."organizationId" WHERE uo."userId"='${idA}' AND o.code='HQ'`) !== "1") fail("A 前提错：应挂 1 条 HQ");
  else ok("建 A：零校区 + UserOrganization{HQ,hq_admin}（吕金鉴同构）");

  // ===== 建测试号 B：零校区 + 无任何 UO（真·游离新账号）=====
  // createUser 对非总部账号强制校区必填，故先挂任意校区合法创建，再 SQL 清空 → 还原「零校区无 UO」形态。
  const createB = await page.evaluate(async ({ username, roleId, campusId }) => {
    const r = await fetch("/api/users", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ nickname: "游离新账号", username, password: "Test_Dummy_123", roleIds: [roleId], campusIds: [campusId] }) });
    return { status: r.status, json: await r.json() };
  }, { username: FREE_NEW, roleId: salesRoleId, campusId: realCampusId });
  if (!createB.json?.success) { fail(`建 B 失败: ${JSON.stringify(createB)}`); cleanup(); await browser.close(); return; }
  const idB = createB.json.data.id;
  psql(`DELETE FROM user_campuses WHERE "userId"='${idB}'`); // 还原零校区
  if (psql(`SELECT count(*) FROM user_campuses WHERE "userId"='${idB}'`) !== "0") fail("B 前提错：应零校区");
  if (psql(`SELECT count(*) FROM user_organizations WHERE "userId"='${idB}'`) !== "0") fail("B 前提错：应无任何 UO");
  else ok("建 B：零校区 + 无任何 UserOrganization（真·游离新账号）");

  // ===== 路径 A：候选过滤 GET — A 被挡、B 仍在 =====
  const candidates = await page.evaluate(async (orgId) =>
    (await (await fetch(`/api/users?simple=true&organizationId=${orgId}`)).json())?.data ?? [], franchise.id);
  const ids = new Set(candidates.map((u) => u.id));
  if (ids.has(idA)) fail("路径A：吕金鉴同构号仍泄漏进加盟商候选（修复未生效）");
  else ok("路径A：吕金鉴同构号已被挡出加盟商候选（泄漏堵住）");
  if (!ids.has(idB)) fail("路径A：真·游离新账号被误挡（逃生口被破坏）");
  else ok("路径A：真·游离新账号仍在候选（逃生口保留）");

  // ===== 端到端：真实吕金鉴(13603079156) 不在该加盟商候选 =====
  const lvHit = await page.evaluate(async ({ orgId, kw }) =>
    (await (await fetch(`/api/users?simple=true&organizationId=${orgId}&keyword=${kw}`)).json())?.data ?? [], { orgId: franchise.id, kw: LVJINJIAN });
  if (lvHit.some((u) => u.mobile === LVJINJIAN)) fail(`端到端：真实吕金鉴(${LVJINJIAN}) 仍出现在「${franchise.name}」候选`);
  else ok(`端到端：真实吕金鉴(${LVJINJIAN}) 已不在「${franchise.name}」候选`);

  // ===== 路径 B：授权硬校验 POST — A 被拒、B 放行（绕过前端直 POST 也要拦）=====
  const postA = await page.evaluate(async ({ userId, organizationId }) => {
    const r = await fetch("/api/user-organizations", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId, organizationId, scopeRole: "franchisee_owner" }) });
    return { status: r.status, json: await r.json() };
  }, { userId: idA, organizationId: franchise.id });
  if (postA.json?.success) { fail("路径B：吕金鉴同构号竟被授权成加盟商所有者（跨租户口子未堵）"); psql(`DELETE FROM user_organizations WHERE "userId"='${idA}' AND "organizationId"='${franchise.id}'`); }
  else if (!/不属于此主体/.test(postA.json?.error?.message ?? "")) fail(`路径B：A 被拒但非归属守卫所拦（疑假阳性）: ${postA.json?.error?.message}`);
  else ok(`路径B：吕金鉴同构号直 POST 授权被归属守卫拒绝：「${postA.json.error.message}」`);

  const postB = await page.evaluate(async ({ userId, organizationId }) => {
    const r = await fetch("/api/user-organizations", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId, organizationId, scopeRole: "franchisee_owner" }) });
    return { status: r.status, json: await r.json() };
  }, { userId: idB, organizationId: franchise.id });
  if (!postB.json?.success) fail(`路径B：真·游离新账号授权失败（逃生口被破坏）: ${JSON.stringify(postB.json)}`);
  else ok("路径B：真·游离新账号可正常授权为加盟商所有者（逃生口保留）");

  // ===== 清理 =====
  cleanup();
  if (psql(`SELECT count(*) FROM users WHERE username IN ('${HQ_BOUND}','${FREE_NEW}')`) !== "0") fail("清理残留测试号");
  else ok("测试号已清理");

  await browser.close();
  if (process.exitCode === 1) console.log("\n❌ 存在失败项");
  else console.log("\n🎉 加盟商候选「游离用户」泄漏修复 dev 全部断言通过");
})();
