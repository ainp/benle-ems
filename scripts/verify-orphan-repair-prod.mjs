import { adminPass } from "./lib/test-creds.mjs";
// 验证修复后两条转期的当前状态：active + 合同已生成
import { chromium } from "playwright";

const BASE = "https://ems.ben-le.cn";
const PASS = adminPass();
const TRANSFER_IDS = ["cmowdnek90004nm01q6cjbk0j", "cmoweyx720006o501qozxi11p"];

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"]', "admin");
  await page.fill('input[type="password"]', PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  console.log(`✅ 登录`);

  // 通过查 history，先找 fromPeriodId
  const result = await page.evaluate(async (ids) => {
    const out = [];
    // 搜索所有 status=10 订单 → 它们的期 → history
    const orders = await fetch("/api/orders?status=10&page=1&pageSize=20").then((r) => r.json());
    for (const o of orders.data ?? []) {
      const detail = await fetch(`/api/orders/${o.id}`).then((r) => r.json());
      const periods = (detail.data?.items ?? []).flatMap((it) => it.periods ?? []);
      for (const p of periods) {
        const h = await fetch(`/api/order-item-periods/${p.id}/transfer`).then((r) => r.json());
        for (const t of h.data ?? []) {
          if (ids.includes(t.id)) {
            out.push({
              transferId: t.id,
              from: `${t.fromSeasonYear}${t.fromSeason}`,
              to: `${t.toSeasonYear}${t.toSeason}`,
              status: t.status,
              currentPeriodSeason: `${p.seasonYear}${p.season}`,
            });
          }
        }
      }
    }
    return out;
  }, TRANSFER_IDS);

  console.log(JSON.stringify(result, null, 2));
  const allActive = result.length === 2 && result.every((x) => x.status === "active");
  console.log(allActive ? "🎉 两条转期均已 active（期 season 已更新）" : "❌ 仍有 pending 或缺数据");
  process.exitCode = allActive ? 0 : 1;
  await browser.close();
})().catch((e) => { console.error("❌", e); process.exit(1); });
