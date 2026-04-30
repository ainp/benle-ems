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

  // 用 page.evaluate 做 API 调用
  async function api(path: string): Promise<string> {
    return page.evaluate(async (path) => {
      // 解析芋道的 localStorage 格式: {c, e, v} 其中 v 是 JSON.stringify 后的值
      const raw = localStorage.getItem("ACCESS_TOKEN") || "";
      let token = "";
      try {
        const parsed = JSON.parse(raw);
        token = JSON.parse(parsed.v); // v 是 "\"xxx\"" 格式
      } catch {}

      const resp = await fetch(`https://api.beloveddrama.com${path}`, {
        headers: {
          "Authorization": `Bearer ${token}`,
          "tenant-id": "1",
        },
      });
      return resp.text();
    }, path);
  }

  // 验证 token
  console.log("=== 验证 token ===");
  const testResp = await api("/admin-api/system/dept/list-all-simple/by/user");
  const testData = JSON.parse(testResp);
  console.log(`部门 API: code=${testData.code}, count=${testData.data?.length || 0}`);

  if (testData.code !== 0) {
    console.log("Token 无效，退出");
    await browser.close();
    return;
  }

  // ===== 1. 合同列表 =====
  console.log("\n=== 1. 合同列表（paid=true）===");
  const listResp = await api("/admin-api/trade/order-agreement/page?pageNo=1&pageSize=5&paid=true");
  const listData = JSON.parse(listResp);
  console.log(`Total: ${listData.data?.total}`);
  if (listData.data?.list?.[0]) {
    console.log(`Keys: ${Object.keys(listData.data.list[0]).join(", ")}`);
    for (let i = 0; i < Math.min(3, listData.data.list.length); i++) {
      const item = listData.data.list[i];
      const { formData, ...rest } = item;
      console.log(`\nRecord ${i}: ${JSON.stringify(rest)}`);
      if (formData) {
        try {
          const fd = JSON.parse(formData);
          console.log(`  formData keys: ${Object.keys(fd).join(", ")}`);
        } catch {}
      }
    }
  }

  // ===== 2. 合同状态统计 =====
  console.log("\n\n=== 2. 合同状态统计 ===");
  for (const s of [0, 1, 2, 3, 4, 5]) {
    const text = await api(`/admin-api/trade/order-agreement/page?pageNo=1&pageSize=1&status=${s}`);
    const data = JSON.parse(text);
    if (data.code === 0) console.log(`  status=${s}: total=${data.data.total}`);
  }

  // ===== 3. 合同详情 =====
  console.log("\n\n=== 3. 合同详情 ===");
  if (listData.data?.list?.[0]) {
    const id = listData.data.list[0].id;
    for (const ep of [
      `/admin-api/trade/order-agreement/get?id=${id}`,
    ]) {
      const text = await api(ep);
      const data = JSON.parse(text);
      console.log(`${ep}: code=${data.code}`);
      if (data.code === 0) console.log(`  Data: ${JSON.stringify(data.data).substring(0, 3000)}`);
    }
  }

  // ===== 4. 已签署合同 formData 完整样本 =====
  console.log("\n\n=== 4. 已签署合同 formData ===");
  const signedResp = await api("/admin-api/trade/order-agreement/page?pageNo=1&pageSize=1&status=1");
  const signedData = JSON.parse(signedResp);
  if (signedData.data?.list?.[0]) {
    const signed = signedData.data.list[0];
    console.log(`完整记录(不含formData): ${JSON.stringify({ ...signed, formData: "[SEE_BELOW]" })}`);
    if (signed.formData) {
      console.log(`\nformData:\n${signed.formData}`);
    }
  }

  // ===== 5. 订单详情中的合同关联 =====
  console.log("\n\n=== 5. 订单详情（含合同关联）===");
  if (listData.data?.list?.[0]) {
    const orderId = listData.data.list[0].orderId;
    const text = await api(`/admin-api/trade/order/get-detail?id=${orderId}`);
    const data = JSON.parse(text);
    if (data.code === 0) {
      const d = data.data;
      console.log(`订单 top keys: ${Object.keys(d).join(", ")}`);
      // 只打印合同相关
      for (const [k, v] of Object.entries(d)) {
        if (k.toLowerCase().includes("agree") || k.toLowerCase().includes("contract") || k === "items") {
          if (k === "items" && Array.isArray(v)) {
            console.log(`\nitems[0] keys: ${Object.keys((v as Record<string,unknown>[])[0]).join(", ")}`);
            for (const [ik, iv] of Object.entries((v as Record<string,unknown>[])[0])) {
              if (ik.toLowerCase().includes("agree") || ik.toLowerCase().includes("contract")) {
                console.log(`  item.${ik}: ${JSON.stringify(iv).substring(0, 500)}`);
              }
            }
          } else {
            console.log(`${k}: ${JSON.stringify(v).substring(0, 500)}`);
          }
        }
      }
    }
  }

  // ===== 6. 合同 CRUD API 探测 =====
  console.log("\n\n=== 6. 合同 CRUD API ===");
  const crudEps = [
    "/admin-api/trade/order-agreement/create",
    "/admin-api/trade/order-agreement/update",
    "/admin-api/trade/order-agreement/generate",
    "/admin-api/trade/order-agreement/sign",
    "/admin-api/trade/order-agreement/pdf",
    "/admin-api/trade/order-agreement/send-email",
    "/admin-api/trade/order-agreement/export-excel",
    "/admin-api/trade/order-agreement/delete",
  ];
  for (const ep of crudEps) {
    const text = await api(ep);
    try {
      const data = JSON.parse(text);
      console.log(`  ${ep}: code=${data.code}, msg=${data.msg?.substring(0, 100)}`);
    } catch {
      console.log(`  ${ep}: non-JSON response`);
    }
  }

  // ===== 7. 查看二维码相关 =====
  console.log("\n\n=== 7. 二维码探测 ===");
  // 从截图中看到合同列有二维码，可能是前端生成的
  // 看看合同记录中的字段是否有URL
  if (listData.data?.list?.[0]) {
    const item = listData.data.list[0];
    console.log("agreementNo:", item.agreementNo);
    // 看看是否有 URL 字段
    for (const [k, v] of Object.entries(item)) {
      if (typeof v === "string" && (v.includes("http") || v.includes("url") || v.includes("qr"))) {
        console.log(`  ${k}: ${v.substring(0, 300)}`);
      }
    }
  }

  // 检查合同未生成(status=0)的记录
  console.log("\n=== status=0 待生成合同 ===");
  const pendingResp = await api("/admin-api/trade/order-agreement/page?pageNo=1&pageSize=3&status=0");
  const pendingData = JSON.parse(pendingResp);
  if (pendingData.data?.list?.[0]) {
    for (const item of pendingData.data.list.slice(0, 2)) {
      console.log(`\n${JSON.stringify(item).substring(0, 1500)}`);
    }
  }

  await browser.close();
  console.log("\n=== 探测完成 ===");
})();
