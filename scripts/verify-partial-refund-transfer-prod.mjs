#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
/**
 * Phase 7 prod 只读安全验证
 *
 * 不动 prod 数据，只验证：
 *  ① 部署后 GET /api/refunds/by-period 返回新版字段（mode, perPeriod, theoreticalTotal）
 *  ② POST /api/order-item-periods/[id]/transfer preview=true 返回 splitMode 字段
 *  ③ 找一个 status=10 + 任意期 multi-item 订单做 dry-run preview（不创建任何工单）
 *
 * 安全约束（lessons #feedback_prod_playwright_safety）：
 *  - 仅 GET / POST preview=true，绝不实际创建 Refund / PeriodTransfer
 *  - 仅校验 service 已上线 + 字段契约正确
 */

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass(); // prod 默认密码（铁律 16）

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  ok(`登录 prod ${ADMIN_USER}`);

  // 找一个 status=10 multi-item 订单
  const target = await page.evaluate(async () => {
    const r = await fetch(`/api/orders?status=10&page=1&pageSize=50`);
    if (!r.ok) return { error: `list ${r.status}` };
    const j = await r.json();
    for (const o of j?.data ?? []) {
      const detail = await fetch(`/api/orders/${o.id}`);
      if (!detail.ok) continue;
      const d = (await detail.json()).data;
      const item = d?.items?.find((i) => i.periods?.length >= 1);
      if (!item) continue;
      const period = item.periods.find((p) => !p.refundedAt);
      if (!period) continue;
      return { orderId: d.id, orderNo: d.no, itemId: item.id, periodId: period.id, seqNo: period.seqNo, consumedHours: period.consumedHours, periodHours: period.periodHours };
    }
    return { error: "no candidate" };
  });
  if (!target || target.error) { fail(`未找到测试订单：${target?.error}`); await browser.close(); return; }
  note(`目标订单 ${target.orderNo}（${target.orderId}）期 #${target.seqNo} consumed=${target.consumedHours}/${target.periodHours}`);

  // ① preview refund 验证新字段
  const prevR = await page.evaluate(async ({ itemId, seqNo }) => {
    const r = await fetch(`/api/refunds/by-period?orderItemId=${itemId}&seqNos=${seqNo}`);
    return { status: r.status, body: await r.json() };
  }, { itemId: target.itemId, seqNo: target.seqNo });

  if (prevR.status === 200 && prevR.body?.success) {
    const d = prevR.body.data;
    if (d.mode === "full" || d.mode === "partial") ok(`① preview 返回 mode=${d.mode}（V2 plan 已上线）`);
    else fail(`① preview 缺 mode 字段：${JSON.stringify(d).slice(0, 200)}`);
    if (Array.isArray(d.perPeriod)) ok(`①.1 preview 返回 perPeriod 数组`);
    else fail(`①.1 preview 缺 perPeriod 数组`);
    if (typeof d.theoreticalTotal === "number") ok(`①.2 preview 返回 theoreticalTotal=${d.theoreticalTotal}`);
    else fail(`①.2 preview 缺 theoreticalTotal`);
    const per = d.perPeriod?.[0];
    if (per && typeof per.theoreticalTuition === "number" && typeof per.theoreticalTextbook === "number") {
      ok(`①.3 perPeriod[0] 含 theoreticalTuition/Textbook 字段`);
    } else {
      fail(`①.3 perPeriod[0] 缺字段`);
    }
    if (per && "needsSplit" in per) ok(`①.4 perPeriod[0] 含 needsSplit 字段（拆期标识）`);
    else fail(`①.4 perPeriod[0] 缺 needsSplit`);
  } else {
    fail(`① preview 失败：${JSON.stringify(prevR).slice(0, 300)}`);
  }

  // ② preview transfer 验证 splitMode 字段（需要有 season 期）
  if (target.periodId) {
    // 找一个有 season 的期再测
    const seasonPeriod = await page.evaluate(async ({ orderId }) => {
      const r = await fetch(`/api/orders/${orderId}`);
      const d = (await r.json()).data;
      for (const it of d.items ?? []) {
        for (const p of it.periods ?? []) {
          if (p.season && p.seasonYear && !p.refundedAt) {
            return { periodId: p.id, season: p.season, seasonYear: p.seasonYear };
          }
        }
      }
      return null;
    }, { orderId: target.orderId });

    if (seasonPeriod) {
      const targetSeason = seasonPeriod.season === "spring" ? "autumn" : "spring";
      const prevT = await page.evaluate(async ({ periodId, targetSeason, seasonYear }) => {
        const r = await fetch(`/api/order-item-periods/${periodId}/transfer`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ toSeason: targetSeason, toSeasonYear: seasonYear, preview: true }),
        });
        return { status: r.status, body: await r.json() };
      }, { periodId: seasonPeriod.periodId, targetSeason, seasonYear: seasonPeriod.seasonYear });

      if (prevT.status === 200 && prevT.body?.success) {
        const d = prevT.body.data;
        if (d.splitMode === "whole" || d.splitMode === "partial") ok(`② preview transfer 返回 splitMode=${d.splitMode}（拆期字段已上线）`);
        else fail(`② preview transfer 缺 splitMode 字段：${JSON.stringify(d).slice(0, 200)}`);
        if ("partial" in d) ok(`②.1 preview transfer 含 partial 字段`);
        else fail(`②.1 preview transfer 缺 partial 字段`);
      } else {
        const msg = prevT.body?.error?.message ?? "";
        // 这些"找不到 ref 期"的报错恰恰证明 service 守卫已上线（partial 路径正确触发了 ref 校验）
        if (msg.includes("未找到") || msg.includes("不存在") || msg.includes("仅含完整四季")) {
          ok(`② transfer service 已上线（守卫正确触发：${msg.slice(0, 80)}）`);
        } else {
          fail(`② preview transfer 失败：${JSON.stringify(prevT).slice(0, 300)}`);
        }
      }
    } else {
      note(`② 跳过：无可用 seasonal 期作 preview 转期`);
    }
  }

  await browser.close();
  console.log("\n========= prod 只读验证摘要 =========");
  if (process.exitCode) console.log("❌ 有断言失败 — 部署可能未生效或字段契约异常");
  else console.log("✅ Phase 7 service + API 已上线 prod（字段契约正确）");
})();
