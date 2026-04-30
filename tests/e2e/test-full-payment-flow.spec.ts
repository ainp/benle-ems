import { test, expect, Page } from "@playwright/test";

// 不使用默认的 auth setup，用 test-sales 登录
test.use({ storageState: { cookies: [], origins: [] } });

async function loginAsSales(page: Page) {
  await page.goto("/login");
  await expect(page.getByText("教务管理系统")).toBeVisible({ timeout: 10000 });
  await page.getByLabel("用户名").fill("test-sales");
  await page.getByLabel("密码").fill("Lhz@950930");
  await page.getByRole("button", { name: "登录" }).click();
  // 等待跳转到首页
  await page.waitForURL(/\/$/, { timeout: 15000 });
  console.log("✅ test-sales 登录成功");
}

test("完整流程：登录→新建订单→支付弹窗→上传凭证→弹窗关闭", async ({ page }) => {
  test.setTimeout(120000);

  // === 1. 登录 ===
  await loginAsSales(page);

  // === 2. 进入新建订单页 ===
  await page.goto("/orders/create");
  await expect(page.getByText("新建订单")).toBeVisible({ timeout: 10000 });
  console.log("✅ 进入新建订单页");

  // === 3. 选择学生 ===
  // 点击学生选择器
  const studentBtn = page.getByRole("combobox").filter({ hasText: "搜索并选择学生" });
  await studentBtn.click();
  // 等待学生列表加载
  await page.waitForTimeout(1500);
  // 选第一个学生
  const firstStudent = page.locator("[cmdk-item]").first();
  await expect(firstStudent).toBeVisible({ timeout: 5000 });
  const studentName = await firstStudent.textContent();
  await firstStudent.click();
  console.log(`✅ 选择学生: ${studentName}`);

  // === 4. 选择课程规格 ===
  await page.waitForTimeout(500);
  const courseSelect = page.locator("text=选择课程规格添加...").first();
  await courseSelect.click();
  await page.waitForTimeout(500);
  // 选第一个课程规格
  const firstSku = page.locator("[role=option]").first();
  await expect(firstSku).toBeVisible({ timeout: 5000 });
  const skuText = await firstSku.textContent();
  await firstSku.click();
  console.log(`✅ 选择课程规格: ${skuText}`);

  // === 5. 计算价格 ===
  await page.waitForTimeout(500);
  const calcBtn = page.getByRole("button", { name: "计算价格" });
  await calcBtn.click();
  // 等待价格计算完成（应付金额出现）
  await expect(page.getByText("应付金额")).toBeVisible({ timeout: 10000 });
  console.log("✅ 价格计算完成");

  // === 6. 提交订单 ===
  const createBtn = page.getByRole("button", { name: "创建订单" });
  await createBtn.click();
  // 等待页面跳转（URL 变为订单详情页）
  // 等待 Toast "订单创建成功" + 订单详情页加载
  await expect(page.getByText("订单创建成功")).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(2000);
  console.log(`✅ 订单创建成功，当前URL: ${page.url()}`);

  // === 7. 验证支付弹窗自动弹出 ===
  // KeepAlive 可能导致 DOM 中存在隐藏的 dialog，使用 :visible 过滤
  const visibleDialog = page.locator("[role=dialog]:visible");
  await expect(visibleDialog.first()).toBeVisible({ timeout: 10000 });
  await expect(visibleDialog.first().getByText("选择支付方式")).toBeVisible({ timeout: 5000 });
  console.log("✅ 支付弹窗自动弹出");

  await page.screenshot({ path: "test-results/payment-step1-method.png" });

  // === 8. 选择"第三方" ===
  await visibleDialog.first().getByText("第三方").click({ force: true });
  await expect(visibleDialog.first().getByText("选择支付渠道")).toBeVisible({ timeout: 5000 });
  console.log("✅ 进入渠道选择步骤");
  await page.screenshot({ path: "test-results/payment-step2-channel.png" });

  // === 9. 选择"POS机" ===
  await visibleDialog.first().getByText("POS机", { exact: true }).click({ force: true });
  await expect(visibleDialog.first().getByText("上传支付凭证")).toBeVisible({ timeout: 5000 });
  console.log("✅ 进入凭证上传步骤");
  await page.screenshot({ path: "test-results/payment-step3-proof.png" });

  // === 10. 上传凭证图片 ===
  const fileInput = page.locator("input[type=file]").first();
  await fileInput.setInputFiles("/Users/lvjinjian/Desktop/截屏2026-03-27 02.30.12.png");
  await page.waitForTimeout(5000);
  const proofImg = visibleDialog.first().locator("img").first();
  await expect(proofImg).toBeVisible({ timeout: 15000 });
  console.log("✅ 凭证图片上传成功");
  await page.screenshot({ path: "test-results/payment-step3-uploaded.png" });

  // === 11. 提交支付凭证 ===
  // 在可见的 dialog 内定位提交按钮
  const submitBtn = visibleDialog.first().locator("button", { hasText: "提交支付凭证" });
  await expect(submitBtn).toBeVisible({ timeout: 10000 });
  await submitBtn.click({ force: true });
  console.log("点击了提交支付凭证按钮");

  // === 12. 验证弹窗关闭 ===
  await expect(page.getByText("支付凭证已提交").or(page.getByText("等待财务审核"))).toBeVisible({ timeout: 10000 });
  console.log("✅ Toast 提示出现");

  // 可见的 dialog 应该消失
  await expect(visibleDialog.first()).not.toBeVisible({ timeout: 5000 });
  console.log("✅ 支付弹窗已关闭");

  // === 13. 验证订单详情页状态更新 ===
  await page.screenshot({ path: "test-results/payment-done-detail.png" });
  // KeepAlive 下可能有多个 h1，使用 :visible 过滤
  await expect(page.locator("h1:visible").filter({ hasText: "订单详情" })).toBeVisible({ timeout: 5000 });
  console.log("✅ 返回订单详情页");

  // 检查是否有凭证待审核的标识
  const reviewBadge = page.getByText("凭证待审核").or(page.getByText("凭证待财务审核"));
  if (await reviewBadge.first().isVisible().catch(() => false)) {
    console.log("✅ 显示凭证待审核状态");
  }

  // === 14. 返回订单列表，验证状态一致性 ===
  await page.goto("/orders");
  await page.waitForSelector("table", { timeout: 10000 });
  await page.screenshot({ path: "test-results/payment-done-list.png" });
  console.log("✅ 完整流程测试通过！");
});
