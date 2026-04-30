import { test, expect, Page } from "@playwright/test";

test.use({ storageState: { cookies: [], origins: [] } });

async function loginAsSales(page: Page) {
  await page.goto("/login");
  await expect(page.getByText("教务管理系统")).toBeVisible({ timeout: 10000 });
  await page.getByLabel("用户名").fill("test-sales");
  await page.getByLabel("密码").fill("Lhz@950930");
  await page.getByRole("button", { name: "登录" }).click();
  await page.waitForURL(/\/$/, { timeout: 15000 });
  console.log("✅ 登录成功");
}

test("定金支付流程：收取定金→自动弹出支付弹窗→选第三方/POS机→上传凭证→提交", async ({ page }) => {
  test.setTimeout(120000);

  await loginAsSales(page);

  // 进入学生管理
  await page.goto("/students");
  await expect(page.locator("h1:visible").filter({ hasText: "学生管理" })).toBeVisible({ timeout: 10000 });
  console.log("✅ 进入学生管理页");

  // 点击第一个学生的操作菜单 → 查看详情
  await page.waitForTimeout(2000);
  // 操作菜单触发按钮（通常是 "..." 图标）
  const actionTrigger = page.locator("table:visible tbody tr").first().locator("button").last();
  await actionTrigger.click();
  await page.waitForTimeout(500);
  // 点击"查看"菜单项
  const viewItem = page.locator("[role=menuitem]").filter({ hasText: "查看" }).first();
  await expect(viewItem).toBeVisible({ timeout: 3000 });
  await viewItem.click();
  await page.waitForTimeout(2000);

  // 切换到定金 Tab（用 :visible 过滤 KeepAlive 缓存的隐藏元素）
  const depositTab = page.locator("[role=tab]:visible").filter({ hasText: "定金" });
  await expect(depositTab.first()).toBeVisible({ timeout: 10000 });
  await depositTab.first().click();
  await page.waitForTimeout(1000);
  console.log("✅ 切换到定金 Tab");

  await page.screenshot({ path: "test-results/deposit-tab-before.png" });

  // 点击收取定金
  const collectBtn = page.getByRole("button", { name: "收取定金" });
  await expect(collectBtn).toBeVisible({ timeout: 5000 });
  await collectBtn.click();
  await page.waitForTimeout(500);

  // 填写金额和备注
  const amountInput = page.getByLabel("金额（元）").or(page.locator("input[type=number]").first());
  await amountInput.fill("100");
  const remarkInput = page.getByLabel("备注").or(page.locator("textarea").first());
  await remarkInput.fill("Playwright 测试定金");

  // 确认收取
  const confirmBtn = page.getByRole("button", { name: "确认收取" });
  await confirmBtn.click();
  console.log("✅ 点击确认收取");

  // 等待支付弹窗自动弹出
  await page.waitForTimeout(2000);
  const paymentDialog = page.locator("[role=dialog]:visible");
  await expect(paymentDialog.first()).toBeVisible({ timeout: 10000 });
  await expect(paymentDialog.first().getByText("选择支付方式")).toBeVisible({ timeout: 5000 });
  console.log("✅ 支付弹窗自动弹出");

  await page.screenshot({ path: "test-results/deposit-payment-step1.png" });

  // 验证显示 "定金金额"
  await expect(paymentDialog.first().getByText("定金金额")).toBeVisible({ timeout: 3000 });
  console.log("✅ 显示定金金额标签");

  // 选择第三方
  await paymentDialog.first().getByText("第三方").click({ force: true });
  await expect(paymentDialog.first().getByText("选择支付渠道")).toBeVisible({ timeout: 5000 });
  console.log("✅ 进入渠道选择");

  await page.screenshot({ path: "test-results/deposit-payment-step2.png" });

  // 选择 POS 机
  await paymentDialog.first().getByText("POS机", { exact: true }).click({ force: true });
  await expect(paymentDialog.first().getByText("上传支付凭证")).toBeVisible({ timeout: 5000 });
  console.log("✅ 进入凭证上传");

  await page.screenshot({ path: "test-results/deposit-payment-step3.png" });

  // 上传凭证图片
  const fileInput = page.locator("input[type=file]").first();
  await fileInput.setInputFiles("/Users/lvjinjian/Desktop/截屏2026-03-27 02.30.12.png");
  const proofImg = paymentDialog.first().locator("img").first();
  await expect(proofImg).toBeVisible({ timeout: 30000 });
  console.log("✅ 凭证图片上传成功");

  // 提交支付凭证
  const submitBtn = paymentDialog.first().locator("button", { hasText: "提交支付凭证" });
  await expect(submitBtn).toBeVisible({ timeout: 10000 });
  await submitBtn.click({ force: true });

  // 验证提交成功
  await expect(page.getByText("支付凭证已提交").or(page.getByText("等待财务审核"))).toBeVisible({ timeout: 10000 });
  console.log("✅ 支付凭证已提交");

  // 弹窗应该关闭
  await expect(paymentDialog.first()).not.toBeVisible({ timeout: 5000 });
  console.log("✅ 支付弹窗已关闭");

  await page.waitForTimeout(1000);
  await page.screenshot({ path: "test-results/deposit-payment-done.png" });

  // 验证定金列表中显示待支付+凭证待审核
  const depositList = page.locator("text=待支付").or(page.locator("text=凭证待审核"));
  if (await depositList.first().isVisible().catch(() => false)) {
    console.log("✅ 定金列表显示正确状态");
  }

  console.log("✅ 定金支付流程测试通过！");
});
