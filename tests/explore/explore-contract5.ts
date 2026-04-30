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

  // 拿 token（登录后在页面上下文中）
  const token = await page.evaluate(() => {
    // 遍历所有 localStorage 键
    const allKeys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)!;
      allKeys.push(key);
    }
    return JSON.stringify(allKeys);
  });
  console.log("LocalStorage keys:", token);

  // 尝试获取 token 的正确 key
  const tokenVal = await page.evaluate(() => {
    // 芋道系统存在 accessToken key
    const keys = ["ACCESS_TOKEN", "accessToken", "token", "ADMIN_TOKEN"];
    for (const k of keys) {
      const v = localStorage.getItem(k);
      if (v && v.length > 20) return v;
    }
    // 尝试所有 key
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)!;
      const val = localStorage.getItem(key) || "";
      if (val.length > 40 && !val.includes("{")) return `${key}=${val}`;
    }
    // 也看看 sessionStorage
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i)!;
      const val = sessionStorage.getItem(key) || "";
      if (val.length > 40 && !val.includes("{")) return `session:${key}=${val}`;
    }
    return "NOT_FOUND";
  });
  console.log("Token:", tokenVal?.substring(0, 100));

  // 抓取页面 cookie
  const cookies = await context.cookies();
  console.log("Cookies:", cookies.map(c => `${c.name}=${c.value.substring(0, 20)}...`).join(", "));

  // 直接通过 JavaScript fetch API 在页面中调用（共享 cookie/session）
  async function apiCall(path: string): Promise<string> {
    return page.evaluate(async (path) => {
      try {
        // 从 localStorage 拿 token（芋道的方式）
        let token = "";
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i)!;
          const val = localStorage.getItem(key) || "";
          // 芋道可能把 token 存在一个 JSON 对象中
          if (val.includes("accessToken")) {
            try {
              const parsed = JSON.parse(val);
              if (parsed.accessToken) {
                token = parsed.accessToken;
                break;
              }
            } catch {}
          }
          if (val.length > 40 && !val.includes("{") && !val.includes(" ")) {
            token = val;
          }
        }

        const resp = await fetch(`https://api.beloveddrama.com${path}`, {
          headers: {
            "Authorization": `Bearer ${token}`,
            "tenant-id": "1",
          },
        });
        return await resp.text();
      } catch (e: unknown) {
        return JSON.stringify({ error: (e as Error).message });
      }
    }, path);
  }

  // 测试一下
  console.log("\n=== 测试 API 调用 ===");
  const testResp = await apiCall("/admin-api/system/dept/list-all-simple/by/user");
  const testData = JSON.parse(testResp);
  console.log(`部门 API: code=${testData.code}, count=${testData.data?.length || 0}`);

  if (testData.code !== 0) {
    // 试试获取完整 localStorage 信息
    const allStorage = await page.evaluate(() => {
      const result: Record<string, string> = {};
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i)!;
        result[key] = (localStorage.getItem(key) || "").substring(0, 200);
      }
      return result;
    });
    console.log("Full localStorage:", JSON.stringify(allStorage, null, 2));
  }

  // ===== 如果 API 可用，继续探测 =====
  if (testData.code === 0) {
    // 1. 合同列表
    console.log("\n=== 合同列表 ===");
    const agListText = await apiCall("/admin-api/trade/order-agreement/page?pageNo=1&pageSize=5&paid=true");
    console.log("合同列表响应:", agListText.substring(0, 5000));

    // 2. 各状态数量
    console.log("\n=== 合同状态统计 ===");
    for (const s of [0, 1, 2, 3]) {
      const text = await apiCall(`/admin-api/trade/order-agreement/page?pageNo=1&pageSize=1&status=${s}`);
      const data = JSON.parse(text);
      if (data.code === 0) console.log(`  status=${s}: total=${data.data.total}`);
    }

    // 3. 订单详情（带合同字段）
    console.log("\n=== 订单详情 ===");
    // 获取东莞校区 deptId=120 的已支付订单
    const orderText = await apiCall("/admin-api/trade/order/page?pageNo=1&pageSize=3&deptId=120&status=30");
    const orderData = JSON.parse(orderText);
    if (orderData.code === 0 && orderData.data?.list?.[0]) {
      const orderId = orderData.data.list[0].id;
      const detailText = await apiCall(`/admin-api/trade/order/get-detail?id=${orderId}`);
      console.log("订单详情:", detailText.substring(0, 5000));
    }

    // 4. 合同创建/二维码 API
    console.log("\n=== 合同 API 端点 ===");
    // 用 GET 试所有可能端点看报错信息
    const endpoints = [
      "/admin-api/trade/order-agreement/create",
      "/admin-api/trade/order-agreement/generate",
      "/admin-api/trade/order-agreement/update",
      "/admin-api/trade/order-agreement/sign",
      "/admin-api/trade/order-agreement/get-qrcode",
      "/admin-api/trade/order-agreement/pdf",
      "/admin-api/trade/order-agreement/export",
      "/admin-api/trade/order-agreement/send-email",
    ];
    for (const ep of endpoints) {
      const text = await apiCall(ep);
      const data = JSON.parse(text);
      console.log(`  ${ep}: code=${data.code}, msg=${data.msg}`);
    }
  }

  await browser.close();
  console.log("\n=== 探测完成 ===");
})();
