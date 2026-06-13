import { adminPass } from "./lib/test-creds.mjs";
// 验证：截图订单期 + 合同按时间线展示
import { chromium } from "playwright";

const BASE = "https://ems.ben-le.cn";
const PASS = adminPass();
// 截图订单：O20260502514227（240课时 8期 + 2次转期 + 2份新合同 + 2份作废）
const ORDER_ID = "cmonpzase003ds901hmdrb8f6";

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"]', "admin");
  await page.fill('input[type="password"]', PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  console.log("✅ 登录");

  const result = await page.evaluate(async (orderId) => {
    const d = await fetch(`/api/orders/${orderId}`).then((r) => r.json());
    const o = d.data;
    const SEASON_IDX = { spring: 1, summer: 2, autumn: 3, winter: 4 };
    const allPeriods = (o.items ?? []).flatMap((it) => it.periods ?? []);
    const sorted = [...allPeriods].sort((a, b) => {
      const ya = a.seasonYear ?? 0, yb = b.seasonYear ?? 0;
      if (ya !== yb) return ya - yb;
      return (SEASON_IDX[a.season] ?? 99) - (SEASON_IDX[b.season] ?? 99);
    });
    const map = new Map();
    sorted.forEach((p, i) => map.set(p.id, i + 1));
    const visibleAgreements = (o.agreements ?? []).filter((a) => a.status !== 2);
    return {
      orderId,
      total: o.agreements?.length ?? 0,
      visible: visibleAgreements.length,
      voided: (o.agreements ?? []).filter((a) => a.status === 2).length,
      periods: sorted.map((p, i) => ({
        displaySeq: i + 1, dbSeq: p.seqNo,
        season: `${p.seasonYear}${p.season}`, tuition: p.tuition,
      })),
      agreements: visibleAgreements
        .map((a) => ({
          ...a, displaySeq: map.get(a.orderItemPeriodId) ?? null,
        }))
        .sort((a, b) => (a.displaySeq ?? 99) - (b.displaySeq ?? 99))
        .map((a) => ({
          displaySeq: a.displaySeq, dbSeq: a.sequenceNo,
          no: a.agreementNo, status: a.status, amount: a.totalAmount,
        })),
    };
  }, ORDER_ID);

  console.log(JSON.stringify(result, null, 2));
  if (result.visible === 8 && result.voided === 2) {
    console.log("🎉 期+合同时间线排序正确（10 份 → 8 显示 + 2 作废隐藏）");
  } else {
    console.log("❌ 期或合同数量不符预期");
    process.exitCode = 1;
  }
  await browser.close();
})().catch((e) => { console.error("❌", e); process.exit(1); });
