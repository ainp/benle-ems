import { chromium } from "playwright";

(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();

  // 登录
  await page.goto("https://ems.beloveddrama.com");
  await page.waitForTimeout(3000);
  await page.locator("input[type=text]:visible, input[placeholder*='账号']:visible").first().fill("13603079156");
  await page.locator("input[type=password]:visible").first().fill("abc123");
  await page.locator("button").filter({ hasText: "登录" }).click();
  await page.waitForTimeout(5000);

  async function api(path: string): Promise<string> {
    return page.evaluate(async (path) => {
      const raw = localStorage.getItem("ACCESS_TOKEN") || "";
      let token = "";
      try { const p = JSON.parse(raw); token = JSON.parse(p.v); } catch {}
      const resp = await fetch(`https://api.beloveddrama.com${path}`, {
        headers: { "Authorization": `Bearer ${token}`, "tenant-id": "1" },
      });
      return resp.text();
    }, path);
  }

  // 1. status=3 的合同样本（333条）
  console.log("=== status=3 合同 ===");
  const s3 = JSON.parse(await api("/admin-api/trade/order-agreement/page?pageNo=1&pageSize=2&status=3"));
  if (s3.code === 0 && s3.data?.list?.[0]) {
    for (const item of s3.data.list) {
      const { formData, ...rest } = item;
      console.log(JSON.stringify(rest));
    }
  }

  // 2. status=4 的合同样本（86条）
  console.log("\n=== status=4 合同 ===");
  const s4 = JSON.parse(await api("/admin-api/trade/order-agreement/page?pageNo=1&pageSize=2&status=4"));
  if (s4.code === 0 && s4.data?.list?.[0]) {
    for (const item of s4.data.list) {
      const { formData, ...rest } = item;
      console.log(JSON.stringify(rest));
    }
  }

  // 3. 查看 order-agreement 和 order item 的关联
  console.log("\n=== 合同与订单项的关联 ===");
  // 一个订单可能有多个合同（每个 orderItemId 对应一到多个合同）
  const sample = JSON.parse(await api("/admin-api/trade/order-agreement/page?pageNo=1&pageSize=10&paid=true"));
  if (sample.code === 0) {
    const orderIds = new Set<number>();
    const orderItemIds = new Set<number>();
    for (const item of sample.data.list) {
      orderIds.add(item.orderId);
      orderItemIds.add(item.orderItemId);
    }
    console.log(`10条合同对应 ${orderIds.size} 个不同订单, ${orderItemIds.size} 个不同订单项`);
    // 看看同一个 orderId 有几个合同
    const orderCount = new Map<number, number>();
    for (const item of sample.data.list) {
      orderCount.set(item.orderId, (orderCount.get(item.orderId) || 0) + 1);
    }
    for (const [oid, count] of orderCount) {
      console.log(`  orderId=${oid}: ${count}条合同`);
    }
  }

  // 4. 看同一个 orderItemId 的多个合同
  console.log("\n=== 同一订单项的多个合同 ===");
  if (sample.code === 0 && sample.data.list?.length > 1) {
    // 找同 orderItemId 的
    const byItem = new Map<number, typeof sample.data.list>();
    for (const item of sample.data.list) {
      if (!byItem.has(item.orderItemId)) byItem.set(item.orderItemId, []);
      byItem.get(item.orderItemId)!.push(item);
    }
    for (const [itemId, items] of byItem) {
      if (items.length > 1) {
        console.log(`orderItemId=${itemId}: ${items.length}条合同`);
        for (const item of items) {
          console.log(`  agreementNo=${item.agreementNo}, name=${item.name}, status=${item.status}`);
        }
      }
    }
  }

  // 5. 查看合同编号规则
  console.log("\n=== 合同编号规则 ===");
  if (sample.code === 0) {
    for (const item of sample.data.list.slice(0, 5)) {
      console.log(`agreementNo=${item.agreementNo}, orderId=${item.orderId}, orderItemId=${item.orderItemId}`);
    }
  }

  // 6. 查看学生合同页面的 API 请求（带 deptId 的列表）
  console.log("\n=== 学生合同列表（东莞120，已签署）===");
  const dg = JSON.parse(await api("/admin-api/trade/order-agreement/page?pageNo=1&pageSize=3&deptId=120&status=1"));
  if (dg.code === 0) {
    console.log(`Total: ${dg.data.total}`);
    if (dg.data.list?.[0]) {
      const { formData, ...rest } = dg.data.list[0];
      console.log(JSON.stringify(rest));
    }
  }

  // 7. 合同的 name 命名规则
  console.log("\n=== 合同 name 规则 ===");
  if (sample.code === 0) {
    for (const item of sample.data.list.slice(0, 5)) {
      console.log(`name="${item.name}"`);
    }
  }

  // 8. 检查 agreementNo 格式是否就是二维码内容
  console.log("\n=== agreementNo 格式分析 ===");
  // o202603271915411-20628-35420-1 → o + 订单号 + 订单ID + 订单项ID + 序号
  if (sample.code === 0 && sample.data.list?.[0]) {
    const no = sample.data.list[0].agreementNo;
    console.log(`agreementNo: ${no}`);
    console.log(`格式: o + 时间戳型订单号 - orderId - orderItemId - 序号`);
  }

  // 9. 查看二维码截图中的二维码图片源
  // 从截图中看，合同旁边有二维码，二维码可能是 base64 或 API 返回的
  // 看看页面上 img 的 src
  console.log("\n=== 进入订单详情页面检查二维码 ===");
  // 收集 agreement 相关网络请求
  const agreementApis: string[] = [];
  page.on("response", async (res) => {
    const url = res.url();
    if (url.includes("agreement") || url.includes("qr") || url.includes("contract")) {
      try {
        agreementApis.push(`${res.request().method()} ${url.replace("https://api.beloveddrama.com", "")} → ${(await res.text()).substring(0, 500)}`);
      } catch {}
    }
  });

  await page.goto("https://ems.beloveddrama.com/trade/order");
  await page.waitForTimeout(5000);

  // 选择校区
  // 点击第一个带"校区"相关的下拉
  await page.screenshot({ path: "test-results/legacy-order-page.png" });

  console.log("\n订单页面捕获的 agreement API:");
  for (const a of agreementApis) {
    console.log(`  ${a}`);
  }

  await browser.close();
  console.log("\n=== 探测完成 ===");
})();
