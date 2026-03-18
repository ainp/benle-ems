import { test, expect } from "@playwright/test";

const BASE_URL = "https://ems-dev-claude.ben-le.net";

test("测量登录到首屏加载时间", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();

  // 收集所有网络请求计时
  const requests: { url: string; duration: number; size: number }[] = [];
  page.on("response", async (response) => {
    const timing = response.request().timing();
    const url = response.url();
    let size = 0;
    try {
      const body = await response.body();
      size = body.length;
    } catch { /* ignore */ }
    requests.push({
      url: url.replace(BASE_URL, ""),
      duration: timing.responseEnd > 0 ? timing.responseEnd : 0,
      size,
    });
  });

  // Step 1: 打开登录页并测量
  const t0 = Date.now();
  await page.goto(BASE_URL, { waitUntil: "networkidle" });
  const loginPageLoaded = Date.now() - t0;
  console.log(`\n=== 登录页加载: ${loginPageLoaded}ms ===`);

  // Step 2: 填写表单并提交
  await page.getByLabel("用户名").fill("admin");
  await page.getByLabel("密码").fill("abc123");

  const t1 = Date.now();
  await page.getByRole("button", { name: "登录" }).click();

  // Step 3: 等待 dashboard 首屏出现
  await page.waitForURL("**/marketing**", { timeout: 60000 });
  const afterRedirect = Date.now() - t1;
  console.log(`=== 登录→重定向完成: ${afterRedirect}ms ===`);

  // 等待首屏内容加载
  await page.waitForSelector("text=销售线索", { timeout: 30000 });
  const firstScreenReady = Date.now() - t1;
  console.log(`=== 登录→首屏可见: ${firstScreenReady}ms ===`);
  console.log(`=== 总计（含登录页加载）: ${loginPageLoaded + firstScreenReady}ms ===`);

  // 输出最慢的 10 个请求
  requests.sort((a, b) => b.duration - a.duration);
  console.log("\n=== 最慢的 10 个请求 ===");
  for (const r of requests.slice(0, 10)) {
    console.log(`  ${r.duration.toFixed(0)}ms  ${(r.size / 1024).toFixed(1)}KB  ${r.url.slice(0, 80)}`);
  }

  // 输出最大的 10 个资源
  requests.sort((a, b) => b.size - a.size);
  console.log("\n=== 最大的 10 个资源 ===");
  for (const r of requests.slice(0, 10)) {
    console.log(`  ${(r.size / 1024).toFixed(1)}KB  ${r.duration.toFixed(0)}ms  ${r.url.slice(0, 80)}`);
  }

  // 断言：首屏应在 10 秒内加载完成（当前基准约 30s）
  console.log(`\n=== 性能判定: 首屏 ${firstScreenReady}ms ${firstScreenReady < 10000 ? "PASS" : "FAIL (>10s)"} ===`);

  await context.close();
});
