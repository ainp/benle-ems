#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// 验证（dev）：成员管理 scopeRole 中文化 + franchise→franchisee 数据修正解除「点不开」
//
// 断言：
//   A1 /api/organizations 加盟商 type==='franchisee'（数据修正落地）
//   A2 加盟商成员管理弹窗：成员角色下拉 = 2 项中文（加盟商所有者/加盟商管理员）
//   A3 HQ 成员管理弹窗：成员角色下拉 = 3 项中文（总部运营总监/财务总监/加盟 BD 经理）
//   A4 真实创建 franchisee_admin 授权成功（证明 service 端 type 守卫已通），随后清理
//   A5 列表表头「成员角色」+ Badge 中文
//
// 跑法：node scripts/verify-scoperole-cn-dev.mjs

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

async function openDialogAndReadRoles(page, orgId) {
  await page.goto(`${BASE}/admin/franchise/organizations/${orgId}`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  await page.getByRole("tab", { name: "成员管理" }).click();
  await page.getByRole("button", { name: /新增成员/ }).click();
  // 等弹窗
  await page.getByText("新增授权").waitFor({ timeout: 5000 });
  // 点开「成员角色」下拉（第二个 Select trigger）
  const trigger = page.getByRole("combobox").nth(1);
  await trigger.click();
  await page.waitForTimeout(300);
  const opts = await page.getByRole("option").allInnerTexts();
  // 关闭下拉 + 弹窗
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);
  await page.keyboard.press("Escape");
  return opts.map((s) => s.trim()).filter(Boolean);
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();

  // 登录（容器刚重启，给重试）
  let logged = false;
  for (let i = 0; i < 20 && !logged; i++) {
    try {
      await page.goto(`${BASE}/login`, { timeout: 8000 });
      await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
      await page.fill('input[type="password"]', ADMIN_PASS);
      await page.click('button[type="submit"]');
      await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
      const me = await page.evaluate(async () => (await fetch("/api/organizations")).status);
      if (me === 200) logged = true;
    } catch { /* retry */ }
    if (!logged) await page.waitForTimeout(3000);
  }
  if (!logged) { fail("登录失败/容器未就绪"); await browser.close(); return; }
  ok("登录 admin");

  // 拿组织列表
  const orgs = await page.evaluate(async () => (await (await fetch("/api/organizations")).json()).data);
  const franchisees = orgs.filter((o) => o.type === "franchisee");
  const hq = orgs.find((o) => o.code === "HQ");
  // A1
  if (franchisees.length >= 1 && orgs.filter((o) => o.type === "franchise").length === 0) {
    ok(`A1 数据修正落地：${franchisees.length} 个加盟商 type='franchisee'，0 个残留 'franchise'`);
  } else {
    fail(`A1 失败：franchisee=${franchisees.length} franchise残留=${orgs.filter((o) => o.type === "franchise").length}`);
  }
  const fr = franchisees[0];
  note(`测试加盟商：${fr?.name}（${fr?.code}） / HQ：${hq?.name}`);

  // A2 加盟商下拉
  const frRoles = await openDialogAndReadRoles(page, fr.id);
  const frJoined = frRoles.join(" | ");
  if (frRoles.length === 2 && frJoined.includes("加盟商所有者") && frJoined.includes("加盟商管理员")) {
    ok(`A2 加盟商下拉可展开且中文：[${frJoined}]`);
  } else {
    fail(`A2 失败：[${frJoined}]（期望 2 项中文）`);
  }

  // A3 HQ 下拉
  const hqRoles = await openDialogAndReadRoles(page, hq.id);
  const hqJoined = hqRoles.join(" | ");
  if (hqRoles.length === 3 && hqJoined.includes("总部运营总监") && hqJoined.includes("总部财务总监") && hqJoined.includes("总部加盟 BD 经理")) {
    ok(`A3 HQ 下拉可展开且中文：[${hqJoined}]`);
  } else {
    fail(`A3 失败：[${hqJoined}]（期望 3 项中文）`);
  }

  // A4 真实创建授权（证明 service type 守卫已通）
  const users = await page.evaluate(async () => (await (await fetch("/api/users?simple=true")).json()).data);
  const u = users?.[0];
  if (!u) { fail("A4 无可用用户"); await browser.close(); return; }
  const created = await page.evaluate(async ({ uid, oid }) => {
    const r = await fetch("/api/user-organizations", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: uid, organizationId: oid, scopeRole: "franchisee_admin" }),
    });
    return { status: r.status, json: await r.json() };
  }, { uid: u.id, oid: fr.id });
  if (created.status === 200 && created.json?.success) {
    ok(`A4 创建 franchisee_admin 授权成功（service 守卫已通，旧数据下会被拒）`);
    // 清理
    const delId = created.json.data.id;
    const del = await page.evaluate(async (id) => (await fetch(`/api/user-organizations?id=${id}`, { method: "DELETE" })).status, delId);
    note(`清理新建授权 id=${delId} → ${del}`);
  } else {
    fail(`A4 创建失败：${JSON.stringify(created.json)}`);
  }

  // A5 列表表头中文
  await page.goto(`${BASE}/admin/franchise/organizations/${fr.id}`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  await page.getByRole("tab", { name: "成员管理" }).click();
  await page.waitForTimeout(500);
  const hasHeader = await page.getByRole("columnheader", { name: "成员角色" }).count();
  const noScopeRoleHeader = (await page.getByText("scopeRole", { exact: true }).count()) === 0;
  if (hasHeader >= 1 && noScopeRoleHeader) ok("A5 列表表头「成员角色」，无 scopeRole 字面量");
  else fail(`A5 失败：成员角色表头=${hasHeader} 残留scopeRole=${!noScopeRoleHeader}`);

  await browser.close();
  console.log(process.exitCode ? "\n❌ 存在失败断言" : "\n🎉 全绿");
})();
