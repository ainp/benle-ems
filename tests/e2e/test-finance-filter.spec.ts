import { test, expect, Page } from "@playwright/test";

test.use({ storageState: { cookies: [], origins: [] } });

async function loginAsAdmin(page: Page) {
  await page.goto("/login");
  await expect(page.getByText("教务管理系统")).toBeVisible({ timeout: 10000 });
  await page.getByLabel("用户名").fill("admin");
  await page.getByLabel("密码").fill("abc123");
  await page.getByRole("button", { name: "登录" }).click();
  await page.waitForURL(/\/$/, { timeout: 15000 });
}

test("财务页面-支付方式级联筛选", async ({ page }) => {
  test.setTimeout(60000);
  await loginAsAdmin(page);

  await page.goto("/finance");
  await expect(page.locator("h1:visible").filter({ hasText: "财务管理" })).toBeVisible({ timeout: 10000 });
  console.log("✅ 进入财务管理页");

  // 等待数据加载
  await page.waitForTimeout(2000);

  // 验证"全部方式"按钮存在（级联下拉触发器）
  const methodBtn = page.getByRole("button", { name: "全部方式" });
  await expect(methodBtn).toBeVisible({ timeout: 5000 });
  console.log("✅ 支付方式筛选按钮存在");

  // 点击展开级联菜单
  await methodBtn.click();
  await page.waitForTimeout(500);

  // 验证"第三方"子菜单存在
  const thirdPartyItem = page.locator("[role=menuitem]").filter({ hasText: "第三方" });
  await expect(thirdPartyItem.first()).toBeVisible({ timeout: 3000 });
  console.log("✅ 第三方选项存在");

  // 验证微信选项
  const wechatItem = page.locator("[role=menuitem]").filter({ hasText: "微信" });
  await expect(wechatItem.first()).toBeVisible({ timeout: 3000 });
  console.log("✅ 微信选项存在");

  // hover 第三方，展开子菜单
  await thirdPartyItem.first().hover();
  await page.waitForTimeout(500);

  // 验证子渠道选项
  const posItem = page.locator("[role=menuitem]").filter({ hasText: "POS机" });
  await expect(posItem.first()).toBeVisible({ timeout: 3000 });
  console.log("✅ POS机子渠道选项存在");

  const emergencyItem = page.locator("[role=menuitem]").filter({ hasText: "应急码" });
  await expect(emergencyItem.first()).toBeVisible({ timeout: 3000 });
  console.log("✅ 应急码子渠道选项存在");

  await page.screenshot({ path: "test-results/finance-filter-cascade.png" });

  // 点击微信筛选
  // 先关闭当前菜单
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  await methodBtn.click();
  await page.waitForTimeout(300);
  await page.locator("[role=menuitem]").filter({ hasText: "微信" }).first().click();
  await page.waitForTimeout(1000);

  // 验证按钮文本变为"微信"
  const updatedBtn = page.getByRole("button", { name: "微信" });
  await expect(updatedBtn).toBeVisible({ timeout: 3000 });
  console.log("✅ 筛选切换到微信成功");

  await page.screenshot({ path: "test-results/finance-filter-wechat.png" });

  console.log("✅ 财务页面级联筛选测试通过！");
});
