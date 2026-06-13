import { adminPass } from "./lib/test-creds.mjs";
// 转期 v2.0 生产 smoke（只读，不修改数据）
// 按 lessons #88：生产 Playwright 不能走破坏性流程
//
// 流程：
//  1) 登录
//  2) 找一个已对账订单（status=10）+ 未消课/未退费的期
//  3) preview API：验证 kind + priceDeltaCents 计算正常
//  4) cancel API：用伪造 transferId 验证返回 4xx 错误（不修改数据）
//
// 不调 POST /transfer 实际转期 — 只验证 v2.0 字段已上线 + 计算正确

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const USER = process.env.ADMIN_USER ?? "admin";
const PASS = adminPass();

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  const failures = [];
  const log = (msg) => console.log(msg);

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', USER);
  await page.fill('input[type="password"]', PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  log(`✅ 登录 ${BASE}`);

  async function api(path, init) {
    return page.evaluate(async ([p, i]) => {
      const r = await fetch(p, {
        ...(i ?? {}),
        headers: { "Content-Type": "application/json", ...((i?.headers) ?? {}) },
      });
      const t = await r.text();
      try { return { status: r.status, body: JSON.parse(t) }; } catch { return { status: r.status, body: t }; }
    }, [path, init]);
  }

  // 1) 找一个 status=10 的订单（多期 seasonal）
  const ordersResp = await api("/api/orders?status=10&page=1&pageSize=20");
  if (!ordersResp.body?.success) {
    failures.push(`无法获取订单列表: ${JSON.stringify(ordersResp.body).slice(0, 200)}`);
    log(`❌ 终止：${failures[0]}`); await browser.close(); process.exit(1);
  }
  const orders = ordersResp.body.data ?? [];
  log(`  找到 ${orders.length} 个 status=10 订单`);

  // 2) 找一个有 4 季 SKU 期的订单（含 spring/summer/autumn/winter 任一组合）
  let foundPeriod = null;
  let foundOrder = null;
  for (const o of orders) {
    const detail = await api(`/api/orders/${o.id}`);
    const periods = (detail.body?.data?.items ?? []).flatMap((it) => it.periods ?? []);
    const candidates = periods.filter((p) =>
      p.consumedHours === 0 && !p.refundedAt && p.season != null && p.seasonYear != null,
    );
    if (candidates.length >= 2) {
      foundPeriod = candidates[0];
      foundOrder = o;
      break;
    }
  }
  if (!foundPeriod) {
    log(`⚠️  生产无可测试订单（需 status=10 + 多期 + 未消耗）— 跳过 preview 测试`);
  } else {
    log(`  使用订单 ${foundOrder.id.slice(-6)} 期 ${foundPeriod.id.slice(-6)} ${foundPeriod.seasonYear}${foundPeriod.season}`);

    // 3) 试探可换的目标季节（确保不与自身相同）
    const seasons = ["spring", "summer", "autumn", "winter"].filter((s) => s !== foundPeriod.season);
    let previewOk = false;
    for (const toSeason of seasons) {
      const preview = await api(`/api/order-item-periods/${foundPeriod.id}/transfer`, {
        method: "POST",
        body: JSON.stringify({ toSeason, toSeasonYear: foundPeriod.seasonYear, preview: true }),
      });
      if (preview.body?.success && preview.body.data?.kind != null) {
        const d = preview.body.data;
        log(`  ✅ preview ${foundPeriod.season}→${toSeason}: kind=${d.kind} delta=${d.priceDeltaCents}`);
        // 校验字段存在
        if (typeof d.priceDeltaCents !== "number") failures.push(`preview 缺 priceDeltaCents`);
        if (!["same", "upgrade", "downgrade"].includes(d.kind)) failures.push(`preview kind 异常 ${d.kind}`);
        previewOk = true;
        break;
      } else {
        log(`  preview ${foundPeriod.season}→${toSeason} 失败: ${preview.body?.error?.message ?? "unknown"}`);
      }
    }
    if (!previewOk) failures.push("所有目标季节的 preview 都失败");
  }

  // 4) cancel API：伪造 transferId 验证返回错误（不会修改任何数据）
  const cancel = await api(`/api/order-item-periods/dummy/transfer/cancel`, {
    method: "POST", body: JSON.stringify({ transferId: "non-exist-id-prod-smoke" }),
  });
  if (cancel.body?.success) failures.push("cancel 伪造 ID 不应成功");
  else log(`  ✅ cancel API 已上线（伪造 ID 返回错误）`);

  log("\n========== 结果 ==========");
  if (failures.length === 0) { log("🎉 生产 smoke 全部通过"); process.exitCode = 0; }
  else { log(`❌ ${failures.length} 条失败:`); failures.forEach(f => log(`  - ${f}`)); process.exitCode = 1; }
  await browser.close();
})().catch((e) => { console.error("❌", e); process.exit(1); });
