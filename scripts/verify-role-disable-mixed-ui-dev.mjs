import { adminPass } from "./lib/test-creds.mjs";
// 真实弹窗验证：admin 打开混合角色用户（吕金鉴 super_admin+sales）编辑弹窗，
// 断言已勾选角色可点（死锁解除）、未勾选执行层仍禁用（互斥保留）。只读，不保存。
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "__e2e_super__";
const ADMIN_PASS = adminPass();
const TARGET = "13603079156"; // 吕金鉴

let pass = 0, fail = 0;
const ok = (m) => { pass++; console.log(`  ✅ ${m}`); };
const bad = (m) => { fail++; process.exitCode = 1; console.log(`  ❌ ${m}`); };

// shadcn Checkbox 渲染为 <button role=checkbox data-state=checked|unchecked disabled?>
async function probe(dialog, labelText) {
  const label = dialog.locator("label", { hasText: labelText }).first();
  const cb = label.locator('button[role="checkbox"]');
  await cb.waitFor({ state: "attached", timeout: 5000 });
  const checked = (await cb.getAttribute("data-state")) === "checked";
  const disabled = await cb.isDisabled();
  return { checked, disabled };
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !/\/login/.test(u.toString()), { timeout: 15000 }).catch(() => {});
  if (/\/login/.test(page.url())) { bad(`登录失败，仍停留 ${page.url()}`); await browser.close(); console.log(`\n结果：${pass} 通过 / ${fail} 失败`); return; }
  ok(`登录成功 → ${page.url()}`);

  await page.goto(`${BASE}/settings`);
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
  await page.getByRole("tab", { name: "用户管理" }).click({ timeout: 15000 });
  await page.waitForTimeout(1000);

  // 搜索目标用户
  const search = page.locator('input[type="text"], input:not([type])').first();
  await search.fill(TARGET);
  await page.waitForTimeout(1200);

  // 点「编辑」
  await page.getByRole("button", { name: "编辑" }).first().click();
  const dialog = page.locator('[role="dialog"]');
  await dialog.locator("text=编辑用户").first().waitFor({ timeout: 8000 });
  ok("打开吕金鉴编辑弹窗");

  // 断言 1：已勾选 super_admin → checked 且 enabled
  const sa = await probe(dialog, "超级管理员");
  if (sa.checked && !sa.disabled) ok("「超级管理员」已勾选且可点（disabled=false）");
  else bad(`「超级管理员」期望 checked&enabled，实际 ${JSON.stringify(sa)}`);

  // 断言 2：已勾选 sales(SDA) → checked 且 enabled
  const sda = await probe(dialog, "SDA");
  if (sda.checked && !sda.disabled) ok("「SDA」已勾选且可点（disabled=false）");
  else bad(`「SDA」期望 checked&enabled，实际 ${JSON.stringify(sda)}`);

  // 断言 3：未勾选执行层「教师」→ 互斥仍生效（disabled=true）
  const teacher = await probe(dialog, "教师");
  if (!teacher.checked && teacher.disabled) ok("「教师」未勾选且仍禁用（互斥保留）");
  else bad(`「教师」期望 unchecked&disabled，实际 ${JSON.stringify(teacher)}`);

  // 断言 4：未勾选管理层「校区管理员」→ 因执行层在场仍禁用
  const ca = await probe(dialog, "校区管理员");
  if (!ca.checked && ca.disabled) ok("「校区管理员」未勾选且仍禁用（执行层在场）");
  else bad(`「校区管理员」期望 unchecked&disabled，实际 ${JSON.stringify(ca)}`);

  await browser.close();
  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  if (fail === 0) console.log("🎉 混合角色编辑弹窗死锁解除 + 互斥保留 全绿（未保存，零数据改动）");
})();
