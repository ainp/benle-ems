#!/usr/bin/env node
// Playwright 验证（dev）：校区管理「收款账户」按钮 → 弹窗 + 集团级轮换开关
//
// 断言：
//   1) 校区管理列表每行有「收款账户」按钮，点击弹出弹窗
//   2) 弹窗含微信支付 / 支付宝两区 + 轮换 Switch
//   3) 切换轮换 Switch → toast 成功
//   4) 关闭重开 → 开关状态持久化（写入 SystemConfig）
//   5) 收尾恢复默认（删除测试 rotation_enabled.* key）

import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { adminPass } from "./lib/test-creds.mjs";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

function prismaExec(script) {
  const wrapped = `
    const { PrismaClient } = require('@prisma/client');
    const p = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
    (async () => { ${script} await p.$disconnect(); })().catch(e => { console.error(e); process.exit(1); });`;
  const b64 = Buffer.from(wrapped).toString("base64");
  return execSync(`docker exec app-claude node -e "eval(Buffer.from('${b64}','base64').toString())"`, { encoding: "utf8" });
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    // ---- 登录 ----
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
    await page.fill('input[type="password"]', ADMIN_PASS);
    await page.click('button[type="submit"]');
    await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    ok(`登录 ${ADMIN_USER} 成功`);

    // ---- 校区管理 ----
    await page.goto(`${BASE}/settings?tab=campuses`);
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    const merchantBtn = page.getByRole("button", { name: "收款账户" }).first();
    await merchantBtn.waitFor({ state: "visible", timeout: 10000 });
    ok("校区列表行内出现「收款账户」按钮");

    // ---- 打开弹窗 ----
    await merchantBtn.click();
    const title = page.getByText(/收款账户 ·/).first();
    await title.waitFor({ state: "visible", timeout: 8000 });
    ok("点击弹出收款账户弹窗");

    // 等异步加载（accounts + rotation）完成：第一个 Switch 渲染出来再断言
    await page.getByRole("switch").first().waitFor({ state: "visible", timeout: 8000 });

    const hasWechat = await page.getByText("微信支付", { exact: true }).first().isVisible().catch(() => false);
    const hasAlipay = await page.getByText("支付宝", { exact: true }).first().isVisible().catch(() => false);
    (hasWechat && hasAlipay) ? ok("弹窗含 微信支付 / 支付宝 两区") : fail("弹窗缺少渠道区");

    const switches = page.getByRole("switch");
    const swCount = await switches.count();
    swCount >= 2 ? ok(`弹窗含 ${swCount} 个轮换 Switch`) : fail(`轮换 Switch 数量不足（${swCount}）`);

    // ---- 切换第一个（微信）轮换开关 ----
    const sw = switches.first();
    const before = await sw.getAttribute("data-state"); // checked / unchecked
    await sw.click();
    // sonner toast
    const toast = page.getByText(/轮换已(开启|关闭)/).first();
    const toastOk = await toast.waitFor({ state: "visible", timeout: 6000 }).then(() => true).catch(() => false);
    toastOk ? ok("切换轮换开关 → toast 成功") : fail("切换开关无 toast");
    await page.waitForTimeout(800);
    const after = await sw.getAttribute("data-state");
    after !== before ? ok(`开关状态切换 ${before} → ${after}`) : fail("开关状态未变化");

    // ---- 关闭重开验证持久化 ----
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);
    await merchantBtn.click();
    await title.waitFor({ state: "visible", timeout: 8000 });
    await page.waitForTimeout(800);
    const persisted = await page.getByRole("switch").first().getAttribute("data-state");
    persisted === after ? ok(`重开后开关持久化（${persisted}）`) : fail(`持久化失败：期望 ${after} 实得 ${persisted}`);

  } catch (e) {
    fail(`异常：${e.message}`);
  } finally {
    await browser.close();
    // 收尾：删除测试期写入的 rotation_enabled key，恢复默认 true
    try {
      const out = prismaExec(`const r = await p.systemConfig.deleteMany({ where: { key: { startsWith: 'rotation_enabled.' } } }); console.log('CLEANED:' + r.count);`);
      const m = out.match(/CLEANED:(\d+)/);
      note(`清理 rotation_enabled key ${m ? m[1] : "?"} 条（恢复默认开）`);
    } catch (e) { note(`清理跳过：${e.message}`); }
  }
  console.log(process.exitCode ? "\n❌ 有失败项" : "\n✅ 全部通过");
})();
