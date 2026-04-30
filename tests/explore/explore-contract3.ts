import { chromium } from "playwright";

(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();

  // 收集 agreement 页面的所有 API
  const allApis: { method: string; url: string; response?: string }[] = [];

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

  // ===== 1. 获取合同列表（测试校区 deptId=101）=====
  console.log("\n=== 合同列表 (测试-斗门 deptId=101) ===");
  const resp1 = await page.request.get(
    "https://api.beloveddrama.com/admin-api/trade/order-agreement/page?pageNo=1&pageSize=5&deptId=101",
    { headers }
  );
  const data1 = JSON.parse(await resp1.text());
  if (data1.code === 0) {
    console.log(`Total: ${data1.data.total}`);
    if (data1.data.list?.[0]) {
      console.log(`Keys: ${Object.keys(data1.data.list[0]).join(", ")}`);
      for (let i = 0; i < Math.min(data1.data.list.length, 3); i++) {
        const item = data1.data.list[i];
        // 不打印 formData（太长），只看其他字段
        const { formData, ...rest } = item;
        console.log(`\n  Record ${i}: ${JSON.stringify(rest).substring(0, 1500)}`);
        if (formData) {
          const fd = JSON.parse(formData);
          console.log(`  formData keys: ${Object.keys(fd).join(", ")}`);
        }
      }
    }
  }

  // ===== 2. 获取所有校区的合同（不带校区过滤）=====
  console.log("\n\n=== 合同列表（全部校区，status=1 已生成）===");
  const resp2 = await page.request.get(
    "https://api.beloveddrama.com/admin-api/trade/order-agreement/page?pageNo=1&pageSize=3&status=1",
    { headers }
  );
  const data2 = JSON.parse(await resp2.text());
  if (data2.code === 0 && data2.data.list?.[0]) {
    const { formData, ...rest } = data2.data.list[0];
    console.log(`Record: ${JSON.stringify(rest).substring(0, 2000)}`);
    if (formData) {
      const fd = JSON.parse(formData);
      console.log(`\nformData 完整字段: ${JSON.stringify(fd, null, 2).substring(0, 3000)}`);
    }
  }

  // ===== 3. 获取合同详情 API =====
  console.log("\n\n=== 合同详情 API ===");
  if (data2.code === 0 && data2.data.list?.[0]) {
    const agreementId = data2.data.list[0].id;
    const detailEndpoints = [
      `/admin-api/trade/order-agreement/get?id=${agreementId}`,
      `/admin-api/trade/order-agreement/get-detail?id=${agreementId}`,
    ];
    for (const ep of detailEndpoints) {
      const resp = await page.request.get(`https://api.beloveddrama.com${ep}`, { headers });
      const data = JSON.parse(await resp.text());
      if (data.code === 0) {
        console.log(`✅ ${ep}`);
        console.log(`  Data: ${JSON.stringify(data.data).substring(0, 3000)}`);
      }
    }
  }

  // ===== 4. 合同生成/创建 API =====
  console.log("\n\n=== 探测合同生成 API ===");
  // 获取一个已支付的测试校区订单
  const orderResp = await page.request.get(
    "https://api.beloveddrama.com/admin-api/trade/order/page?pageNo=1&pageSize=5&deptId=101",
    { headers }
  );
  const orderData = JSON.parse(await orderResp.text());
  if (orderData.code === 0 && orderData.data?.list?.length > 0) {
    console.log(`\n测试校区订单列表 total=${orderData.data.total}`);
    for (let i = 0; i < Math.min(3, orderData.data.list.length); i++) {
      const o = orderData.data.list[i];
      console.log(`  订单 ${i}: id=${o.id}, no=${o.no}, status=${o.status}, payStatus=${o.payStatus}`);
    }

    // 获取第一个订单的详情
    const orderId = orderData.data.list[0].id;
    const detResp = await page.request.get(
      `https://api.beloveddrama.com/admin-api/trade/order/get-detail?id=${orderId}`,
      { headers }
    );
    const detData = JSON.parse(await detResp.text());
    if (detData.code === 0) {
      const det = detData.data;
      console.log(`\n订单详情 keys: ${Object.keys(det).join(", ")}`);
      // 查找合同相关字段
      const contractFields = Object.entries(det).filter(([k]) =>
        k.includes("contract") || k.includes("agreement") || k.includes("Agreement") || k.includes("Contract")
      );
      console.log(`合同相关字段: ${JSON.stringify(contractFields)}`);

      // items 里的合同字段
      if (det.items?.[0]) {
        console.log(`\nItem keys: ${Object.keys(det.items[0]).join(", ")}`);
        const itemContractFields = Object.entries(det.items[0]).filter(([k]) =>
          k.includes("contract") || k.includes("agreement") || k.includes("Agreement") || k.includes("Contract")
        );
        console.log(`Item 合同字段: ${JSON.stringify(itemContractFields)}`);
      }

      console.log(`\n订单详情完整: ${JSON.stringify(det).substring(0, 5000)}`);
    }
  }

  // ===== 5. 导航到订单详情页面并拦截网络请求 =====
  console.log("\n\n=== 导航到已有订单详情页（拦截二维码请求）===");
  page.on("response", async (res) => {
    const url = res.url();
    if (url.includes("admin-api") && !url.includes("dict") && !url.includes("menu") && !url.includes("tenant") && !url.includes("permission") && !url.includes("unread")) {
      try {
        const text = await res.text();
        allApis.push({
          method: res.request().method(),
          url: url.replace("https://api.beloveddrama.com", ""),
          response: text.substring(0, 2000),
        });
      } catch {}
    }
  });

  if (orderData.code === 0 && orderData.data?.list?.length > 0) {
    const orderId = orderData.data.list[0].id;
    allApis.length = 0;
    // 尝试直接打开订单详情弹窗
    await page.goto(`https://ems.beloveddrama.com/trade/order`);
    await page.waitForTimeout(5000);

    console.log(`\n订单页面捕获 ${allApis.length} 个 API:`);
    for (const api of allApis) {
      console.log(`  ${api.method} ${api.url}`);
    }
  }

  // ===== 6. 查看合同状态枚举 =====
  console.log("\n\n=== 合同状态枚举 ===");
  // 查看不同 status 的合同数量
  for (const status of [0, 1, 2, 3, 4, 5]) {
    const resp = await page.request.get(
      `https://api.beloveddrama.com/admin-api/trade/order-agreement/page?pageNo=1&pageSize=1&status=${status}`,
      { headers }
    );
    const data = JSON.parse(await resp.text());
    if (data.code === 0) {
      console.log(`  status=${status}: total=${data.data.total}`);
    }
  }

  // ===== 7. 查看合同二维码生成 =====
  console.log("\n\n=== 查看合同二维码和 formData ===");
  // 获取 status=0（待生成）的合同
  const pendingResp = await page.request.get(
    "https://api.beloveddrama.com/admin-api/trade/order-agreement/page?pageNo=1&pageSize=3&status=0",
    { headers }
  );
  const pendingData = JSON.parse(await pendingResp.text());
  if (pendingData.code === 0) {
    console.log(`待生成合同: total=${pendingData.data.total}`);
    if (pendingData.data.list?.[0]) {
      const pending = pendingData.data.list[0];
      const { formData, ...rest } = pending;
      console.log(`  Record: ${JSON.stringify(rest)}`);
    }
  }

  // 获取 status=1（已签署）的合同，看看 receiverMail / pdfUrl 等字段
  const signedResp = await page.request.get(
    "https://api.beloveddrama.com/admin-api/trade/order-agreement/page?pageNo=1&pageSize=2&status=1",
    { headers }
  );
  const signedData = JSON.parse(await signedResp.text());
  if (signedData.code === 0 && signedData.data.list?.length > 0) {
    console.log(`\n已签署合同 total=${signedData.data.total}`);
    for (const item of signedData.data.list) {
      console.log(`\n完整记录: ${JSON.stringify(item).substring(0, 3000)}`);
    }
  }

  await browser.close();
  console.log("\n=== 探测完成 ===");
})();
