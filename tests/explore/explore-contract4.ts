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
  console.log("✅ 登录成功");

  // 用 page.evaluate 发 fetch（带 cookie + token）
  async function apiFetch(path: string, method = "GET", body?: string) {
    return page.evaluate(async ({ path, method, body }) => {
      const token = (() => {
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i)!;
          const val = localStorage.getItem(key) || "";
          if (val.length > 50 && (key.toLowerCase().includes("token") || key.toLowerCase().includes("access"))) return val;
        }
        return "";
      })();

      const headers: Record<string, string> = {
        "Authorization": `Bearer ${token}`,
        "tenant-id": "1",
        "Content-Type": "application/json",
      };

      const resp = await fetch(`https://api.beloveddrama.com${path}`, {
        method,
        headers,
        body: body || undefined,
      });
      return resp.text();
    }, { path, method, body });
  }

  // ===== 1. 合同列表 =====
  console.log("\n=== 合同列表（已支付订单的合同）===");
  // 不带校区过滤，paid=true
  const listText = await apiFetch("/admin-api/trade/order-agreement/page?pageNo=1&pageSize=5&paid=true");
  const listData = JSON.parse(listText);
  if (listData.code === 0) {
    console.log(`Total: ${listData.data.total}`);
    if (listData.data.list?.[0]) {
      console.log(`Keys: ${Object.keys(listData.data.list[0]).join(", ")}`);
      for (let i = 0; i < Math.min(3, listData.data.list.length); i++) {
        const item = listData.data.list[i];
        const { formData, ...rest } = item;
        console.log(`\nRecord ${i}: ${JSON.stringify(rest).substring(0, 2000)}`);
        if (formData) {
          try {
            const fd = JSON.parse(formData);
            console.log(`formData keys: ${Object.keys(fd).join(", ")}`);
          } catch {
            console.log(`formData(raw): ${formData.substring(0, 200)}`);
          }
        }
      }
    }
  } else {
    console.log(`Error: ${listData.msg}`);
  }

  // ===== 2. 测试校区 deptId=101 的合同 =====
  console.log("\n\n=== 测试校区合同 ===");
  const testText = await apiFetch("/admin-api/trade/order-agreement/page?pageNo=1&pageSize=5&deptId=101");
  const testData = JSON.parse(testText);
  if (testData.code === 0) {
    console.log(`Total: ${testData.data.total}`);
    if (testData.data.list?.[0]) {
      for (const item of testData.data.list.slice(0, 2)) {
        const { formData, ...rest } = item;
        console.log(`\nRecord: ${JSON.stringify(rest).substring(0, 2000)}`);
      }
    }
  }

  // ===== 3. 合同状态枚举 =====
  console.log("\n\n=== 合同状态枚举统计 ===");
  for (const status of [0, 1, 2, 3, 4, 5]) {
    const text = await apiFetch(`/admin-api/trade/order-agreement/page?pageNo=1&pageSize=1&status=${status}`);
    const data = JSON.parse(text);
    if (data.code === 0) {
      console.log(`status=${status}: total=${data.data.total}`);
    }
  }

  // ===== 4. 获取一个合同的详情 =====
  console.log("\n\n=== 合同详情 ===");
  if (listData.code === 0 && listData.data.list?.[0]) {
    const agId = listData.data.list[0].id;
    for (const ep of [
      `/admin-api/trade/order-agreement/get?id=${agId}`,
      `/admin-api/trade/order-agreement/get-detail?id=${agId}`,
    ]) {
      const text = await apiFetch(ep);
      const data = JSON.parse(text);
      if (data.code === 0) {
        console.log(`\n✅ ${ep}`);
        console.log(`Data: ${JSON.stringify(data.data).substring(0, 3000)}`);
      } else {
        console.log(`❌ ${ep}: ${data.msg}`);
      }
    }
  }

  // ===== 5. 订单详情中的合同关联 =====
  console.log("\n\n=== 订单详情中的合同字段 ===");
  // 获取一个有合同的订单
  if (listData.code === 0 && listData.data.list?.[0]) {
    const orderId = listData.data.list[0].orderId;
    const detText = await apiFetch(`/admin-api/trade/order/get-detail?id=${orderId}`);
    const detData = JSON.parse(detText);
    if (detData.code === 0) {
      const det = detData.data;
      console.log(`订单详情 top-level keys: ${Object.keys(det).join(", ")}`);

      // 检查 items
      if (det.items?.[0]) {
        console.log(`\nItem keys: ${Object.keys(det.items[0]).join(", ")}`);
        // 查找合同相关字段
        for (const [k, v] of Object.entries(det.items[0])) {
          if (k.toLowerCase().includes("agree") || k.toLowerCase().includes("contract")) {
            console.log(`  ${k}: ${JSON.stringify(v).substring(0, 500)}`);
          }
        }
      }

      // 查找顶层合同字段
      for (const [k, v] of Object.entries(det)) {
        if (k.toLowerCase().includes("agree") || k.toLowerCase().includes("contract")) {
          console.log(`  ${k}: ${JSON.stringify(v).substring(0, 500)}`);
        }
      }

      // 打印完整 items
      if (det.items) {
        console.log(`\nItems 完整: ${JSON.stringify(det.items).substring(0, 3000)}`);
      }
    }
  }

  // ===== 6. 合同生成/签署 API =====
  console.log("\n\n=== 合同生成/签署 API 探测 ===");
  // 试 create/generate
  const genEndpoints = [
    "/admin-api/trade/order-agreement/create",
    "/admin-api/trade/order-agreement/generate",
    "/admin-api/trade/order-agreement/get-qrcode",
  ];
  for (const ep of genEndpoints) {
    // GET 方式试试（看报错信息来推断参数）
    const text = await apiFetch(ep);
    const data = JSON.parse(text);
    console.log(`${ep}: code=${data.code}, msg=${data.msg}`);
  }

  // ===== 7. 签署合同的 formData 完整样本 =====
  console.log("\n\n=== 已签署合同 formData 完整样本 ===");
  const signedText = await apiFetch("/admin-api/trade/order-agreement/page?pageNo=1&pageSize=1&status=1");
  const signedData = JSON.parse(signedText);
  if (signedData.code === 0 && signedData.data.list?.[0]) {
    const signed = signedData.data.list[0];
    console.log(`\n完整记录(不含formData): ${JSON.stringify({ ...signed, formData: "[SEE BELOW]" })}`);
    if (signed.formData) {
      console.log(`\nformData: ${signed.formData.substring(0, 5000)}`);
    }
  }

  await browser.close();
  console.log("\n=== 探测完成 ===");
})();
