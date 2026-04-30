import { chromium } from "playwright";

(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();

  // 捕获所有 API 请求
  const allApis: { method: string; url: string; body?: string; status?: number; response?: string }[] = [];
  page.on("response", async (res) => {
    const url = res.url();
    if (url.includes("admin-api")) {
      try {
        const text = await res.text();
        allApis.push({
          method: res.request().method(),
          url: url.replace("https://api.beloveddrama.com", ""),
          body: res.request().postData()?.substring(0, 500) || undefined,
          status: res.status(),
          response: text.substring(0, 3000),
        });
      } catch {}
    }
  });

  // 登录
  await page.goto("https://ems.beloveddrama.com");
  await page.waitForTimeout(3000);
  await page.locator("input[type=text]:visible, input[placeholder*='账号']:visible").first().fill("13603079156");
  await page.locator("input[type=password]:visible").first().fill("abc123");
  await page.locator("button").filter({ hasText: "登录" }).click();
  await page.waitForTimeout(5000);
  console.log("✅ 登录成功");

  const token = await page.evaluate(() => {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)!;
      const val = localStorage.getItem(key) || "";
      if (val.length > 50) return val;
    }
    return "";
  });
  const headers = { "Authorization": `Bearer ${token}`, "tenant-id": "1" };

  // 清空之前的 API 日志
  allApis.length = 0;

  // 导航到学生合同页面
  console.log("\n=== 导航到学生合同页面 ===");
  await page.goto("https://ems.beloveddrama.com/student/agreement");
  await page.waitForTimeout(5000);
  await page.screenshot({ path: "test-results/legacy-agreement-page.png" });

  console.log(`\n捕获到 ${allApis.length} 个 API 请求:`);
  for (const api of allApis) {
    console.log(`\n${api.method} ${api.url}`);
    if (api.body) console.log(`  Body: ${api.body}`);
    console.log(`  Response: ${api.response?.substring(0, 2000)}`);
  }

  // 清空后进入订单详情
  allApis.length = 0;

  console.log("\n\n=== 进入订单详情页 ===");
  // 直接进入订单列表
  await page.goto("https://ems.beloveddrama.com/trade/order");
  await page.waitForTimeout(5000);

  // 获取斗门校区ID
  const deptResp = await page.request.get("https://api.beloveddrama.com/admin-api/system/dept/list-all-simple", { headers });
  const deptData = JSON.parse(await deptResp.text());
  const doumen = deptData.data?.find((d: {name: string}) => d.name.includes("斗门"));
  console.log(`斗门校区: ${doumen ? `id=${doumen.id}` : "未找到"}`);

  // 用API直接查 已支付的订单
  const orderResp = await page.request.get(
    `https://api.beloveddrama.com/admin-api/trade/order/page?pageNo=1&pageSize=5${doumen ? `&deptId=${doumen.id}` : ""}`,
    { headers }
  );
  const orderText = await orderResp.text();
  const orderData = JSON.parse(orderText);

  if (orderData.code === 0 && orderData.data?.list?.length > 0) {
    const firstOrder = orderData.data.list[0];
    console.log(`\n订单 keys: ${Object.keys(firstOrder).join(", ")}`);
    console.log(`订单数据: ${JSON.stringify(firstOrder).substring(0, 3000)}`);

    // 进入订单详情页
    allApis.length = 0;
    console.log(`\n进入订单详情: id=${firstOrder.id}`);
    await page.goto(`https://ems.beloveddrama.com/trade/order?id=${firstOrder.id}`);
    await page.waitForTimeout(5000);

    console.log(`\n详情页捕获到 ${allApis.length} 个 API:`);
    for (const api of allApis) {
      if (!api.url.includes("dict") && !api.url.includes("menu") && !api.url.includes("tenant") && !api.url.includes("permission")) {
        console.log(`\n${api.method} ${api.url}`);
        if (api.body) console.log(`  Body: ${api.body}`);
        console.log(`  Response: ${api.response?.substring(0, 2000)}`);
      }
    }

    // 尝试直接用 get-detail API
    allApis.length = 0;
    const detailResp = await page.request.get(
      `https://api.beloveddrama.com/admin-api/trade/order/get-detail?id=${firstOrder.id}`,
      { headers }
    );
    const detailData = JSON.parse(await detailResp.text());
    if (detailData.code === 0) {
      console.log(`\n✅ 订单详情 get-detail:`);
      const detail = detailData.data;
      console.log(`  Keys: ${Object.keys(detail).join(", ")}`);
      console.log(`  Full: ${JSON.stringify(detail).substring(0, 5000)}`);
    }
  } else {
    console.log(`订单查询结果: code=${orderData.code}, msg=${orderData.msg}`);
    console.log(`  Response: ${orderText.substring(0, 1000)}`);
  }

  // 尝试不同的 agreement/contract API 路径
  console.log("\n\n=== 深度探测 agreement API ===");
  const deepEndpoints = [
    "/admin-api/trade/order/agreement/page?pageNo=1&pageSize=5",
    "/admin-api/trade/order-agreement/page?pageNo=1&pageSize=5",
    "/admin-api/student/agreement/page?pageNo=1&pageSize=5",
    "/admin-api/edu/student/agreement/page?pageNo=1&pageSize=5",
    "/admin-api/crm/contract/page?pageNo=1&pageSize=5",
    "/admin-api/trade/order/contract/page?pageNo=1&pageSize=5",
  ];

  for (const ep of deepEndpoints) {
    try {
      const resp = await page.request.get(`https://api.beloveddrama.com${ep}`, { headers });
      const data = JSON.parse(await resp.text());
      if (data.code === 0) {
        console.log(`✅ ${ep} → total=${data.data?.total || data.data?.length || "?"}`);
        if (data.data?.list?.[0]) console.log(`  Keys: ${Object.keys(data.data.list[0]).join(", ")}`);
        if (data.data?.list?.[0]) console.log(`  Data: ${JSON.stringify(data.data.list[0]).substring(0, 2000)}`);
      }
    } catch {}
  }

  await browser.close();
  console.log("\n=== 探测完成 ===");
})();
