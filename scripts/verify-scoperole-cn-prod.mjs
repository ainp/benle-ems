#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// prod 只读验证：成员管理 scopeRole 中文化已上线（不写库）
//   P1 加盟商成员管理弹窗：成员角色下拉 = 2 项中文（加盟商所有者/加盟商管理员）→ 证明「点不开」已解 + 中文化
//   P2 HQ 成员管理弹窗：成员角色下拉 = 3 项中文（总部运营/财务总监/加盟 BD 经理）
//   P3 列表表头「成员角色」+ 无 scopeRole 字面量
// 跑法：node scripts/verify-scoperole-cn-prod.mjs

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();
const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

async function readRoles(page, orgId) {
  await page.goto(`${BASE}/admin/franchise/organizations/${orgId}`);
  await page.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => {});
  await page.getByRole("tab", { name: "成员管理" }).click();
  await page.getByRole("button", { name: /新增成员/ }).click();
  await page.getByText("新增授权").waitFor({ timeout: 6000 });
  await page.getByRole("combobox").nth(1).click();
  await page.waitForTimeout(400);
  const opts = (await page.getByRole("option").allInnerTexts()).map((s) => s.trim()).filter(Boolean);
  await page.keyboard.press("Escape"); await page.waitForTimeout(150);
  await page.keyboard.press("Escape");
  return opts;
}

const browser = await chromium.launch({ headless: true });
await (async () => {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, ignoreHTTPSErrors: true });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => {});
  const ready = await page.evaluate(async () => (await fetch("/api/organizations")).status);
  if (ready !== 200) { fail(`session 未就绪 status=${ready}`); return; }
  ok("登录 admin");

  const orgs = await page.evaluate(async () => (await (await fetch("/api/organizations")).json()).data);
  const fr = orgs.find((o) => o.type === "franchisee");
  const hq = orgs.find((o) => o.code === "HQ");
  if (!fr || !hq) { fail(`未取到 franchisee/HQ org（franchisee=${orgs.filter((o)=>o.type==="franchisee").length}）`); return; }
  note(`加盟商=${fr.name}（${fr.code}） HQ=${hq.name}`);

  const frRoles = await readRoles(page, fr.id);
  const frJoin = frRoles.join(" | ");
  if (frRoles.length === 2 && frJoin.includes("加盟商所有者") && frJoin.includes("加盟商管理员"))
    ok(`P1 加盟商下拉可展开且中文：[${frJoin}]`);
  else fail(`P1 失败：[${frJoin}]`);

  const hqRoles = await readRoles(page, hq.id);
  const hqJoin = hqRoles.join(" | ");
  if (hqRoles.length === 3 && hqJoin.includes("总部运营总监") && hqJoin.includes("总部财务总监") && hqJoin.includes("总部加盟 BD 经理"))
    ok(`P2 HQ 下拉可展开且中文：[${hqJoin}]`);
  else fail(`P2 失败：[${hqJoin}]`);

  await page.goto(`${BASE}/admin/franchise/organizations/${fr.id}`);
  await page.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => {});
  await page.getByRole("tab", { name: "成员管理" }).click();
  await page.waitForTimeout(600);
  const hasHeader = await page.getByRole("columnheader", { name: "成员角色" }).count();
  const noEn = (await page.getByText("scopeRole", { exact: true }).count()) === 0;
  if (hasHeader >= 1 && noEn) ok("P3 列表表头「成员角色」，无 scopeRole 字面量");
  else fail(`P3 失败：表头=${hasHeader} 残留scopeRole=${!noEn}`);
})().catch((e) => fail(`异常：${e.message}`)).finally(async () => {
  await browser.close();
  console.log(process.exitCode ? "\n❌ 存在失败断言" : "\n🎉 prod 全绿");
});
