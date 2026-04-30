import { chromium } from "playwright";

(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();

  // 登录
  console.log("=== 登录旧系统 ===");
  await page.goto("https://ems.beloveddrama.com");
  await page.waitForTimeout(3000);
  await page.locator("input[type=text]:visible, input[placeholder*='账号']:visible").first().fill("13603079156");
  await page.locator("input[type=password]:visible").first().fill("abc123");
  await page.locator("button").filter({ hasText: "登录" }).click();
  await page.waitForTimeout(5000);
  console.log("✅ 登录成功");

  // 获取 token
  const token = await page.evaluate(() => {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)!;
      const val = localStorage.getItem(key) || "";
      if (val.length > 50 && (key.includes("token") || key.includes("Token") || key.includes("ACCESS"))) return val;
    }
    return "";
  });
  const headers = { "Authorization": `Bearer ${token}`, "tenant-id": "1" };

  // ===== API 直接探测（不依赖 UI）=====
  console.log("\n=== API 枚举探测合同端点 ===");

  const prefixes = ["edu", "trade", "marketing", "system"];
  const resources = ["contract", "agreement", "enroll", "student-contract", "order-contract", "student-agreement"];
  const actions = ["page?pageNo=1&pageSize=5", "list"];

  for (const prefix of prefixes) {
    for (const resource of resources) {
      for (const action of actions) {
        const ep = `/admin-api/${prefix}/${resource}/${action}`;
        try {
          const resp = await page.request.get(`https://api.beloveddrama.com${ep}`, { headers });
          const text = await resp.text();
          const data = JSON.parse(text);
          if (data.code === 0) {
            console.log(`\n✅ ${ep}`);
            if (data.data?.list?.[0]) {
              console.log(`  Total: ${data.data.total}`);
              console.log(`  Keys: ${Object.keys(data.data.list[0]).join(", ")}`);
              console.log(`  First: ${JSON.stringify(data.data.list[0]).substring(0, 3000)}`);
            } else if (Array.isArray(data.data)) {
              console.log(`  Count: ${data.data.length}`);
              if (data.data[0]) console.log(`  Keys: ${Object.keys(data.data[0]).join(", ")}`);
              if (data.data[0]) console.log(`  First: ${JSON.stringify(data.data[0]).substring(0, 2000)}`);
            } else {
              console.log(`  Data: ${JSON.stringify(data.data).substring(0, 500)}`);
            }
          }
        } catch {}
      }
    }
  }

  // ===== 订单详情——查看合同字段 =====
  console.log("\n=== 订单列表（查找合同相关字段）===");
  // 查测试--珠海斗门校区的订单，先获取校区ID
  try {
    const deptResp = await page.request.get(
      "https://api.beloveddrama.com/admin-api/system/dept/list-all-simple",
      { headers }
    );
    const deptData = JSON.parse(await deptResp.text());
    if (deptData.code === 0) {
      const doumen = deptData.data.find((d: {name: string}) => d.name.includes("斗门"));
      if (doumen) {
        console.log(`斗门校区: id=${doumen.id}, name=${doumen.name}`);

        // 获取该校区的已支付订单
        const orderResp = await page.request.get(
          `https://api.beloveddrama.com/admin-api/trade/order/page?pageNo=1&pageSize=5&status=30&deptId=${doumen.id}`,
          { headers }
        );
        const orderData = JSON.parse(await orderResp.text());
        if (orderData.code === 0 && orderData.data?.list?.length > 0) {
          const order = orderData.data.list[0];
          console.log(`\n订单 keys: ${Object.keys(order).join(", ")}`);
          console.log(`订单数据(前3000字): ${JSON.stringify(order).substring(0, 3000)}`);

          // 获取详情
          const detailResp = await page.request.get(
            `https://api.beloveddrama.com/admin-api/trade/order/get-detail?id=${order.id}`,
            { headers }
          );
          const detailText = await detailResp.text();
          console.log(`\n订单详情(前5000字): ${detailText.substring(0, 5000)}`);

          // 尝试获取合同二维码
          for (const prefix of ["trade", "edu"]) {
            const qrEndpoints = [
              `/admin-api/${prefix}/contract/get-qrcode?orderId=${order.id}`,
              `/admin-api/${prefix}/contract/create?orderId=${order.id}`,
              `/admin-api/${prefix}/order/get-contract?orderId=${order.id}`,
              `/admin-api/${prefix}/order-item/get-contract?orderItemId=${order.items?.[0]?.id || 1}`,
            ];
            for (const qrEp of qrEndpoints) {
              try {
                const qrResp = await page.request.get(`https://api.beloveddrama.com${qrEp}`, { headers });
                const qrText = await qrResp.text();
                const qrData = JSON.parse(qrText);
                if (qrData.code === 0) {
                  console.log(`\n✅ ${qrEp}`);
                  console.log(`  Data: ${JSON.stringify(qrData.data).substring(0, 2000)}`);
                }
              } catch {}
            }
          }
        } else {
          // 试试不带状态过滤
          const orderResp2 = await page.request.get(
            `https://api.beloveddrama.com/admin-api/trade/order/page?pageNo=1&pageSize=3&deptId=${doumen.id}`,
            { headers }
          );
          const orderData2 = JSON.parse(await orderResp2.text());
          if (orderData2.code === 0 && orderData2.data?.list?.length > 0) {
            console.log(`\n斗门订单(无状态过滤) keys: ${Object.keys(orderData2.data.list[0]).join(", ")}`);
            console.log(`数据: ${JSON.stringify(orderData2.data.list[0]).substring(0, 3000)}`);
          }
        }
      }
    }
  } catch (e) {
    console.log("错误:", e);
  }

  // ===== UI 导航到学生合同 =====
  console.log("\n=== UI 导航到学生合同 ===");
  // 展开"学生管理"父菜单
  const studentMgmt = page.locator(".el-sub-menu__title").filter({ hasText: "学生管理" });
  if (await studentMgmt.count() > 0) {
    await studentMgmt.first().click();
    await page.waitForTimeout(1000);
    const contractItem = page.locator(".el-menu-item:visible").filter({ hasText: "学生合同" });
    if (await contractItem.count() > 0) {
      await contractItem.first().click();
      await page.waitForTimeout(5000);
      console.log("进入学生合同页面, URL:", page.url());
      await page.screenshot({ path: "test-results/legacy-contract-page.png" });
    }
  }

  await browser.close();
  console.log("\n=== 探测完成 ===");
})();
