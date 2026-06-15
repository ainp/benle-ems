#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// 机构成员角色「编辑」功能 + 三路径提权约束一致 验证（dev）：
//   1. 新增守卫：HQ 内 sales 用户挂 hq_admin → 被拒（堵「新增成员」之前没守的后门）
//   2. 新增正交：sales 用户挂 hq_bd → 成功（hq_bd 与主角色正交，不约束）
//   3. 编辑守卫：把该 hq_bd 成员 PUT 改成 hq_admin/hq_finance → 被拒
//   4. 编辑成功：现有 super_admin 成员 hq_admin↔hq_finance 自由改（DB 验证 scopeRole 变化 + 恢复）
// 跑法：node scripts/verify-userorg-edit-dev.mjs
import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";
const JESSIE = "13672752360"; // 现有 HQ super_admin 成员（杨乐盈，hq_admin）

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

function psql(sql) {
  return execSync(`docker exec postgres-claude psql -U ems -d ems -t -A -c ${JSON.stringify(sql)}`, { encoding: "utf8" }).trim();
}

const HQ_ORG_ID = psql(`SELECT id FROM organizations WHERE code='HQ' LIMIT 1`);
const SALES_USER = psql(`SELECT u.id FROM users u JOIN user_roles ur ON ur."userId"=u.id JOIN roles r ON r.id=ur."roleId" WHERE r.code='sales' AND u."deletedAt" IS NULL AND EXISTS(SELECT 1 FROM user_campuses uc JOIN campuses c ON c.id=uc."campusId" JOIN organizations o ON o.id=c."organizationId" WHERE uc."userId"=u.id AND o.code='HQ') AND NOT EXISTS(SELECT 1 FROM user_organizations uo WHERE uo."userId"=u.id) LIMIT 1`);
const JESSIE_UO = psql(`SELECT uo.id FROM user_organizations uo JOIN organizations o ON o.id=uo."organizationId" JOIN users u ON u.id=uo."userId" WHERE o.code='HQ' AND uo."scopeRole"='hq_admin' AND u.username='${JESSIE}' LIMIT 1`);
const uoScope = (id) => psql(`SELECT "scopeRole" FROM user_organizations WHERE id='${id}'`);

(async () => {
  if (!HQ_ORG_ID || !SALES_USER || !JESSIE_UO) { fail(`前置数据缺失 HQ=${!!HQ_ORG_ID} sales=${!!SALES_USER} jessieUO=${!!JESSIE_UO}`); return; }
  psql(`DELETE FROM user_organizations WHERE "userId"='${SALES_USER}'`); // 预清理

  const browser = await chromium.launch({ headless: true });
  const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', "admin");
  await page.fill('input[type="password"]', adminPass());
  await page.click('button[type="submit"]');
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  if ((await page.evaluate(async () => (await fetch("/api/roles")).status)) !== 200) { fail("session 未就绪"); await browser.close(); return; }
  ok("登录 admin");

  const post = (body) => page.evaluate(async (b) => {
    const r = await fetch("/api/user-organizations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
    return r.json();
  }, body);
  const put = (body) => page.evaluate(async (b) => {
    const r = await fetch("/api/user-organizations", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
    return r.json();
  }, body);

  // ===== Step 1: 新增守卫 —— HQ 内 sales 用户挂 hq_admin 被拒（堵后门）=====
  const g1 = await post({ userId: SALES_USER, organizationId: HQ_ORG_ID, scopeRole: "hq_admin" });
  if (g1?.success) fail("Step1 sales 用户挂 hq_admin 竟成功 → 提权后门未堵");
  else if (!/仅可授予/.test(g1?.error?.message ?? "")) fail(`Step1 被拒但非主角色守卫: ${g1?.error?.message}`);
  else ok(`Step1 新增守卫：sales+hq_admin 被拒「${g1.error.message}」`);

  // ===== Step 2: 新增正交 —— sales 用户挂 hq_bd 成功（正交不约束）=====
  const add = await post({ userId: SALES_USER, organizationId: HQ_ORG_ID, scopeRole: "hq_bd" });
  if (!add?.success) fail(`Step2 sales+hq_bd 应成功（hq_bd 正交不约束）却失败: ${JSON.stringify(add?.error)}`);
  else ok("Step2 新增正交：sales+hq_bd 成功（hq_bd 与主角色正交）");
  const memberId = add?.data?.id;

  // ===== Step 3: 编辑守卫 —— 把 hq_bd 成员改成 hq_admin / hq_finance 被拒 =====
  if (memberId) {
    const eg1 = await put({ id: memberId, scopeRole: "hq_admin" });
    if (eg1?.success) fail("Step3 编辑 sales 成员→hq_admin 竟成功 → 编辑后门未堵");
    else if (!/仅可授予/.test(eg1?.error?.message ?? "")) fail(`Step3 被拒但非守卫: ${eg1?.error?.message}`);
    else ok(`Step3 编辑守卫：hq_bd→hq_admin 被拒「${eg1.error.message}」`);
    const eg2 = await put({ id: memberId, scopeRole: "hq_finance" });
    if (eg2?.success) fail("Step3b 编辑 sales 成员→hq_finance 竟成功");
    else ok("Step3b 编辑守卫：hq_bd→hq_finance 被拒");
    // 清理测试成员
    await page.evaluate(async (id) => fetch(`/api/user-organizations?id=${id}`, { method: "DELETE" }), memberId);
  }
  psql(`DELETE FROM user_organizations WHERE "userId"='${SALES_USER}'`); // 兜底清理

  // ===== Step 4: 编辑成功 —— super_admin 成员 hq_admin↔hq_finance 自由改（DB 验证 + 恢复）=====
  if (uoScope(JESSIE_UO) !== "hq_admin") { fail(`Step4 前置：杨乐盈应为 hq_admin，实际 ${uoScope(JESSIE_UO)}`); }
  const e1 = await put({ id: JESSIE_UO, scopeRole: "hq_finance" });
  if (!e1?.success) fail(`Step4 super_admin 成员改 hq_finance 失败: ${JSON.stringify(e1?.error)}`);
  else if (uoScope(JESSIE_UO) !== "hq_finance") fail(`Step4 DB scopeRole 未变（${uoScope(JESSIE_UO)}）`);
  else ok("Step4 编辑成功：super_admin 成员 hq_admin→hq_finance（DB 已变）");
  // 恢复
  const e2 = await put({ id: JESSIE_UO, scopeRole: "hq_admin" });
  if (!e2?.success || uoScope(JESSIE_UO) !== "hq_admin") fail(`Step4 恢复 hq_admin 失败（当前 ${uoScope(JESSIE_UO)}）`);
  else ok("Step4 已恢复 hq_admin（零净变化）");

  await browser.close();
  if (process.exitCode === 1) console.log("\n❌ 存在失败项");
  else console.log("\n🎉 机构成员编辑 + 三路径约束一致 dev 全部断言通过");
})();
