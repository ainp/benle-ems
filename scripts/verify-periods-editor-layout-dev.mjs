#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证（dev）：新建订单页期明细排版 — 删除"选班"按钮后右侧学费/教材文字单行显示
//
// 步骤：
//   1) admin 登录
//   2) 打开 /orders/create
//   3) 添加两种 SKU：rolling 课时池 + multi-seasonal 多期
//   4) 截屏 + 断言右侧"学费/教材"文本所在 div 高度 ≤ 单行高度

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1200 } });
  const page = await ctx.newPage();

  // 登录
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  note("登录完成");

  // 打开新建订单
  await page.goto(`${BASE}/orders/create`);
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(800);
  note("到达 /orders/create");

  // 打开 SKU 下拉
  const skuTrigger = page.locator('button:has-text("选择课程规格添加")').first();
  if ((await skuTrigger.count()) === 0) { fail("未找到 SKU 下拉触发按钮"); await browser.close(); return; }
  await skuTrigger.click();
  await page.waitForTimeout(500);

  // 列出所有 SKU 文本并分类（含 "课时池" 字样 → rolling；其余按"X期"判定 multi）
  const opts = page.locator('[role="option"]');
  const total = await opts.count();
  note(`SKU 下拉项数：${total}`);

  let rollingIdx = -1, seasonalIdx = -1;
  for (let i = 0; i < total; i++) {
    const t = (await opts.nth(i).textContent()) ?? "";
    if (rollingIdx < 0 && /课时池|滚动|rolling/i.test(t)) { rollingIdx = i; note(`rolling 候选 #${i}: ${t.slice(0, 80)}`); }
    if (seasonalIdx < 0 && /多期|期\s*[·•]|[2-9]\s*期|spring|summer|春|暑|秋|寒/.test(t) && !/课时池/.test(t)) {
      seasonalIdx = i; note(`seasonal 候选 #${i}: ${t.slice(0, 80)}`);
    }
    if (rollingIdx >= 0 && seasonalIdx >= 0) break;
  }

  // 没识别成功时兜底前两个，主要为了截屏能展现两种期形态
  if (rollingIdx < 0) rollingIdx = 0;
  if (seasonalIdx < 0) seasonalIdx = total > 1 ? 1 : 0;

  await opts.nth(rollingIdx).click();
  await page.waitForTimeout(400);
  await skuTrigger.click();
  await page.waitForTimeout(400);
  await opts.nth(seasonalIdx).click();
  await page.waitForTimeout(400);

  await page.keyboard.press("Escape").catch(() => {});
  await page.waitForTimeout(400);

  // 截屏
  await page.screenshot({ path: "/tmp/periods-editor-layout.png", fullPage: true });
  note("已截屏 /tmp/periods-editor-layout.png");

  // 断言：右侧 "学费" 文本所在 div 高度 ≤ 28px（单行 text-xs 约 16-20px，留余量）
  const priceCells = page.locator('div.col-span-6.text-right:has-text("学费")');
  const count = await priceCells.count();
  note(`右侧学费/教材单元格数量：${count}`);
  if (count === 0) { fail("未找到 col-span-6 学费单元格 — 可能 CSS 类名漂移"); await browser.close(); return; }

  let maxH = 0;
  for (let i = 0; i < count; i++) {
    const h = await priceCells.nth(i).evaluate((el) => el.getBoundingClientRect().height);
    maxH = Math.max(maxH, h);
  }
  note(`最大高度：${maxH}px`);
  if (maxH <= 28) ok(`期明细右侧学费/教材单行显示（max=${maxH}px ≤ 28px）`);
  else fail(`期明细右侧学费/教材换行了（max=${maxH}px > 28px）`);

  await browser.close();
})();
