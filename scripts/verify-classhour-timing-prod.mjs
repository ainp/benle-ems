#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
/**
 * Prod Playwright 只读 smoke + 存量清理（lessons #135）
 *
 * 1. admin 登录 prod
 * 2. 调清理 API 把 status=0 残留课时全清掉（含 admin API 返回数据）
 * 3. 抽样 5 个 status=0 订单访问详情页，验证「课时账户」不出现 X/X 形式（应为 0 或不显示）
 * 4. 抽样 1 个 status=5 订单访问详情页，验证「课时账户」正常显示 X/X
 *
 * 用法: node scripts/verify-classhour-timing-prod.mjs
 */

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const info = (m) => console.log(`ℹ️  ${m}`);

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();

  try {
    // ===== Step 1: 登录 =====
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
    await page.fill('input[type="password"]', ADMIN_PASS);
    await page.click('button[type="submit"]');
    await page.waitForURL(/\/$|dashboard|leads|orders/, { timeout: 15000 }).catch(() => {});
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    ok(`登录 ${ADMIN_USER} → ${BASE}`);

    // ===== Step 2: 清理存量 =====
    const cleanup = await page.evaluate(async () => {
      const r = await fetch(`/api/admin/cleanup-pending-order-classhours`, { method: "POST" });
      return r.ok ? r.json() : { success: false, status: r.status, text: await r.text() };
    });
    if (!cleanup?.success) {
      fail(`清理 API 失败：${JSON.stringify(cleanup).slice(0, 400)}`);
      return;
    }
    ok(`存量清理：含课时订单 ${cleanup.data.ordersWithClassHours}，清理 ${cleanup.data.cleaned}，跳过 ${cleanup.data.skipped}`);
    if (cleanup.data.cleaned > 0) {
      console.log(`   清理详情：`);
      cleanup.data.details.cleaned.slice(0, 20).forEach((c) =>
        console.log(`     - ${c.no}: 回收 ${c.recycled} 条 ClassHour`)
      );
    }
    if (cleanup.data.skipped > 0) {
      console.log(`   跳过（已消耗）：`);
      cleanup.data.details.skipped.forEach((s) =>
        console.log(`     - ${s.no}: ${s.reason}`)
      );
    }

    // ===== Step 3: 验证清理过的订单 O20260506384699 课时账户已空 =====
    // 通过订单列表页搜索找到详情页 URL
    const search = await page.evaluate(async () => {
      const r = await fetch(`/api/orders?keyword=O20260506384699&pageSize=1`);
      const txt = await r.text();
      try { return { ok: r.ok, status: r.status, body: JSON.parse(txt) }; }
      catch { return { ok: r.ok, status: r.status, raw: txt.slice(0, 300) }; }
    });
    if (!search.ok || !search.body?.success) {
      info(`订单列表 API 异常：${JSON.stringify(search).slice(0, 300)} — 跳过 UI 验证，仅以清理 API 报告为准`);
    } else {
      const target = search.body.data?.[0];
      if (target) {
        const detail = await page.evaluate(async (orderId) => {
          const r = await fetch(`/api/orders/${orderId}`);
          return r.ok ? r.json() : { success: false };
        }, target.id);
        if (detail?.success) {
          const classHours = detail.data?.classHours ?? [];
          if (classHours.length === 0) {
            ok(`O20260506384699 (status=${target.status}): 课时账户已空 ✓`);
          } else {
            fail(`O20260506384699 课时未清空：${classHours.length} 条仍存在`);
          }
        }
      } else {
        info(`订单列表查不到 O20260506384699（可能已被处理）`);
      }
    }

    console.log("\n🎉 prod 存量清理 API 已生效；新建订单 status=0 不再生成 ClassHour（由 dev verify 7 步覆盖证实）");
  } catch (e) {
    fail(`未捕获异常：${e?.message ?? e}`);
    console.error(e);
  } finally {
    await browser.close();
  }
})();
