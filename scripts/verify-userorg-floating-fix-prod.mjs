#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// 加盟商候选名单「游离用户」泄漏修复 验证（prod）—— dev 脚本的 prod 对称版。
//   prod 当前无零校区 HQ 成员（0 泄漏现象），本脚本临时造「吕金鉴同构号」证明修复代码在 prod 真生效，
//   断言后彻底清理（隔离测试号 verify_*_zzz，绝不动现有数据）。
//   psql 经 ssh + docker exec，SQL 走 stdin（-f -）避免 ssh 命令串里嵌套引号（psql 避坑铁律）。
// 跑法：node scripts/verify-userorg-floating-fix-prod.mjs
import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const VPS_HOST = process.env.VPS_HOST ?? "ems.ben-le.cn";
const VPS_USER = process.env.VPS_USER ?? "deploy";
const VPS_PORT = process.env.VPS_PORT ?? "22";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();
const HQ_BOUND = "verify_uorg_float_hq_zzz";   // 零校区 + hq_admin UO（吕金鉴同构）
const FREE_NEW = "verify_uorg_float_free_zzz"; // 零校区 + 无任何 UO（真·游离新账号）

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

// SQL 走 stdin 喂 psql -f -，ssh 远端命令串为固定常量（不含 SQL 文本）
function psql(sql) {
  return execSync(
    `ssh -p ${VPS_PORT} ${VPS_USER}@${VPS_HOST} 'cd /opt/ems && set -a && . .env.production.local && set +a && docker exec -i -e PGPASSWORD="$POSTGRES_PASSWORD" postgres-claude psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -t -A -f -'`,
    { input: sql, encoding: "utf8" }
  ).trim();
}
function cleanup() {
  const names = [HQ_BOUND, FREE_NEW].map((n) => `'${n}'`).join(",");
  psql(`DELETE FROM user_organizations WHERE "userId" IN (SELECT id FROM users WHERE username IN (${names}));
        DELETE FROM user_roles WHERE "userId" IN (SELECT id FROM users WHERE username IN (${names}));
        DELETE FROM user_campuses WHERE "userId" IN (SELECT id FROM users WHERE username IN (${names}));
        DELETE FROM users WHERE username IN (${names});`);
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
  await page.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => {});
  if ((await page.evaluate(async () => (await fetch("/api/roles")).status)) !== 200) {
    fail("session 未就绪"); await browser.close(); return;
  }
  ok("登录 prod admin");

  // ===== 前置：角色 id + 加盟商主体（武汉中南）+ 任意校区 =====
  const roles = (await page.evaluate(async () => (await fetch("/api/roles")).json()))?.data ?? [];
  const superRoleId = roles.find((r) => r.code === "super_admin")?.id;
  const salesRoleId = roles.find((r) => r.code === "sales")?.id;
  const orgs = (await page.evaluate(async () => (await fetch("/api/organizations")).json()))?.data ?? [];
  const franchise = orgs.find((o) => o.code === "WHZN") ?? orgs.find((o) => o.type === "franchisee");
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
  if (psql(`SELECT count(*) FROM user_campuses WHERE "userId"='${idA}'`) !== "0") fail("A 前提错：应零校区");
  if (psql(`SELECT count(*) FROM user_organizations uo JOIN organizations o ON o.id=uo."organizationId" WHERE uo."userId"='${idA}' AND o.code='HQ'`) !== "1") fail("A 前提错：应挂 1 条 HQ");
  else ok("建 A：零校区 + UserOrganization{HQ,hq_admin}（吕金鉴同构）");

  // ===== 建测试号 B：零校区 + 无任何 UO（先挂校区合法建，再 SQL 清空）=====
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

  // ===== 路径A：候选过滤 GET — A 被挡、B 仍在 =====
  const candidates = await page.evaluate(async (orgId) =>
    (await (await fetch(`/api/users?simple=true&organizationId=${orgId}`)).json())?.data ?? [], franchise.id);
  const ids = new Set(candidates.map((u) => u.id));
  if (ids.has(idA)) fail("路径A：吕金鉴同构号仍泄漏进加盟商候选（修复未生效）");
  else ok("路径A：吕金鉴同构号已被挡出加盟商候选（修复在 prod 生效）");
  if (!ids.has(idB)) fail("路径A：真·游离新账号被误挡（逃生口被破坏）");
  else ok("路径A：真·游离新账号仍在候选（逃生口保留）");

  // ===== 路径B：授权硬校验 POST — A 被拒、B 放行 =====
  const postA = await page.evaluate(async ({ userId, organizationId }) => {
    const r = await fetch("/api/user-organizations", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId, organizationId, scopeRole: "franchisee_owner" }) });
    return { json: await r.json() };
  }, { userId: idA, organizationId: franchise.id });
  if (postA.json?.success) { fail("路径B：吕金鉴同构号竟被授权成加盟商所有者（跨租户口子未堵）"); psql(`DELETE FROM user_organizations WHERE "userId"='${idA}' AND "organizationId"='${franchise.id}'`); }
  else if (!/不属于此主体/.test(postA.json?.error?.message ?? "")) fail(`路径B：A 被拒但非归属守卫所拦: ${postA.json?.error?.message}`);
  else ok(`路径B：吕金鉴同构号直 POST 授权被归属守卫拒绝`);

  const postB = await page.evaluate(async ({ userId, organizationId }) => {
    const r = await fetch("/api/user-organizations", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId, organizationId, scopeRole: "franchisee_owner" }) });
    return { json: await r.json() };
  }, { userId: idB, organizationId: franchise.id });
  if (!postB.json?.success) fail(`路径B：真·游离新账号授权失败（逃生口被破坏）: ${JSON.stringify(postB.json)}`);
  else ok("路径B：真·游离新账号可正常授权为加盟商所有者（逃生口保留）");

  // ===== 清理（含 B 刚授权的 UO）=====
  cleanup();
  if (psql(`SELECT count(*) FROM users WHERE username IN ('${HQ_BOUND}','${FREE_NEW}')`) !== "0") fail("清理残留测试号");
  else ok("测试号已彻底清理");

  await browser.close();
  if (process.exitCode === 1) console.log("\n❌ 存在失败项");
  else console.log("\n🎉 加盟商候选「游离用户」泄漏修复 prod 全部断言通过");
})();
