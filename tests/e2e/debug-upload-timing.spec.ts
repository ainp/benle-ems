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

test("测量凭证图片上传耗时", async ({ page }) => {
  test.setTimeout(120000);

  // 监听浏览器控制台输出（来自 uploadImage 和 handleFileSelect 的计时日志）
  page.on("console", (msg) => {
    const text = msg.text();
    if (text.includes("[上传计时]") || text.includes("[uploadImage]")) {
      console.log(`[浏览器] ${text}`);
    }
  });

  // 监听网络请求计时
  const uploadTimings: Record<string, number> = {};
  page.on("request", (req) => {
    if (req.url().includes("/api/upload")) {
      uploadTimings[req.url()] = Date.now();
      console.log(`[网络] POST /api/upload 开始`);
    }
  });
  page.on("response", (res) => {
    if (res.url().includes("/api/upload")) {
      const started = uploadTimings[res.url()] || 0;
      console.log(`[网络] POST /api/upload 响应 ${res.status()} (${started ? Date.now() - started + "ms" : "?"})`);
    }
  });

  await loginAsSales(page);

  // 新建订单
  await page.goto("/orders/create");
  await expect(page.getByText("新建订单")).toBeVisible({ timeout: 10000 });

  // 选择学生
  const studentBtn = page.getByRole("combobox").filter({ hasText: "搜索并选择学生" });
  await studentBtn.click();
  await page.waitForTimeout(1500);
  await page.locator("[cmdk-item]").first().click();

  // 选择课程规格
  await page.waitForTimeout(500);
  await page.locator("text=选择课程规格添加...").first().click();
  await page.waitForTimeout(500);
  await page.locator("[role=option]").first().click();

  // 计算价格
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: "计算价格" }).click();
  await expect(page.getByText("应付金额")).toBeVisible({ timeout: 10000 });

  // 创建订单
  await page.getByRole("button", { name: "创建订单" }).click();
  await expect(page.getByText("订单创建成功")).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(2000);
  console.log("✅ 订单创建完成");

  // 选择第三方 → POS机
  const dialog = page.locator("[role=dialog]:visible").first();
  await expect(dialog).toBeVisible({ timeout: 10000 });
  await dialog.getByText("第三方").click({ force: true });
  await expect(dialog.getByText("选择支付渠道")).toBeVisible({ timeout: 5000 });
  await dialog.getByText("POS机", { exact: true }).click({ force: true });
  await expect(dialog.getByText("上传支付凭证")).toBeVisible({ timeout: 5000 });
  console.log("✅ 进入凭证上传步骤");

  // === 第一张图片：精确计时 ===
  const imgPath = "/Users/lvjinjian/Desktop/截屏2026-03-27 02.30.12.png";

  console.log("\n=== 第一张图片上传计时 ===");
  const t1Start = Date.now();
  console.log(`[计时] 开始选择文件 @ ${t1Start}`);

  const fileInput = page.locator("input[type=file]").first();
  await fileInput.setInputFiles(imgPath);
  console.log(`[计时] setInputFiles 完成 @ ${Date.now()} (+${Date.now() - t1Start}ms)`);

  // 等待图片出现（R2 URL 返回后才会显示 img）
  const firstImg = dialog.locator("img").first();
  await expect(firstImg).toBeVisible({ timeout: 30000 });
  const t1End = Date.now();
  console.log(`[计时] 第一张图片可见 @ ${t1End} (+${t1End - t1Start}ms)`);
  console.log(`\n📊 第一张图片总耗时: ${t1End - t1Start}ms\n`);

  await page.screenshot({ path: "test-results/upload-timing-first.png" });

  // === 第二张图片：精确计时 ===
  console.log("=== 第二张图片上传计时 ===");
  const t2Start = Date.now();
  console.log(`[计时] 开始选择文件 @ ${t2Start}`);

  // 需要再次获取 file input（之前的值已清空）
  const fileInput2 = page.locator("input[type=file]").first();
  await fileInput2.setInputFiles(imgPath);
  console.log(`[计时] setInputFiles 完成 @ ${Date.now()} (+${Date.now() - t2Start}ms)`);

  // 等待第二张图片出现
  const secondImg = dialog.locator("img").nth(1);
  await expect(secondImg).toBeVisible({ timeout: 30000 });
  const t2End = Date.now();
  console.log(`[计时] 第二张图片可见 @ ${t2End} (+${t2End - t2Start}ms)`);
  console.log(`\n📊 第二张图片总耗时: ${t2End - t2Start}ms\n`);

  await page.screenshot({ path: "test-results/upload-timing-second.png" });

  console.log(`\n📊 差异: 第一张 ${t1End - t1Start}ms vs 第二张 ${t2End - t2Start}ms`);
});
