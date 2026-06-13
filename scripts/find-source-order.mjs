import { adminPass } from "./lib/test-creds.mjs";
// 通过历史 transfer ID 反查原订单
import { chromium } from "playwright";
const BASE = "https://ems.ben-le.cn";
const PASS = adminPass();
const TRANSFER_IDS = ["cmowdnek90004nm01q6cjbk0j", "cmoweyx720006o501qozxi11p"];

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"]', "admin");
  await page.fill('input[type="password"]', PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});

  const result = await page.evaluate(async (ids) => {
    // 通过订单列表逐个查找
    const found = new Set();
    let pageNum = 1;
    while (found.size < 1 && pageNum <= 10) {
      const list = await fetch(`/api/orders?page=${pageNum}&pageSize=50`).then((r) => r.json());
      for (const o of list.data ?? []) {
        const d = await fetch(`/api/orders/${o.id}`).then((r) => r.json());
        const periods = (d.data?.items ?? []).flatMap((it) => it.periods ?? []);
        if (periods.length >= 8) {
          for (const p of periods) {
            const h = await fetch(`/api/order-item-periods/${p.id}/transfer`).then((r) => r.json());
            for (const t of h.data ?? []) {
              if (ids.includes(t.id)) {
                found.add(JSON.stringify({ orderId: o.id, orderNo: o.no, status: o.status, periods: periods.length }));
              }
            }
          }
        }
        if (found.size > 0) break;
      }
      pageNum++;
    }
    return [...found].map((s) => JSON.parse(s));
  }, TRANSFER_IDS);
  console.log(JSON.stringify(result, null, 2));
  await browser.close();
})().catch((e) => { console.error("❌", e); process.exit(1); });
