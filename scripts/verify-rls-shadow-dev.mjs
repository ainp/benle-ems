#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M2.6 阶段 6 — rls-shadow-audit 四项 DB 侧巡检验证（dev）
//
// 跑法：node scripts/verify-rls-shadow-dev.mjs
// 前置：deny migration 已应用 + app 容器 ENABLE_RLS=true 重建 + /login 200
//
// 验证 collectRlsShadowFailures 四项巡检在 dev 真实 DB 上全绿：
//   ① policy/role 健康（12 表 org_isolation + ENABLE+FORCE + ems_app 非 super/非 bypassrls）
//   ② 注入链路端到端冒烟（设 org→只见该 org / 不存在 org→0 / bypass→全量；基准经 bypass 事务）
//   ③ null-org 黑洞扫描（经 bypass 事务）④ deny-by-default 生效（无上下文裸连接 0 行）
// 巡检结果只取决于 DB policy（与 ENABLE_RLS flag 无关），deny migration 应用后即可验证。

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  try {
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
    await page.fill('input[type="password"]', ADMIN_PASS);
    await page.click('button[type="submit"]');
    await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});

    const meCheck = await page.evaluate(async () => {
      const r = await fetch("/api/holidays?year=2026");
      return { status: r.status };
    });
    if (meCheck.status !== 200) { fail(`session 未就绪：${JSON.stringify(meCheck)}`); return; }
    ok("admin 登录（session ok）");

    const res = await page.evaluate(async () => {
      const r = await fetch("/api/admin/dev-test-rls-shadow", {
        method: "POST", headers: { "content-type": "application/json" }, body: "{}",
      });
      return { status: r.status, json: await r.json().catch(() => ({})) };
    });

    if (res.status !== 200 || !res.json?.success) {
      fail(`shadow 端点未返回 success：${res.status} ${JSON.stringify(res.json).slice(0, 400)}`);
      return;
    }

    const { summary, total, passed, cases } = res.json.data;
    for (const c of cases) {
      if (c.ok) ok(`${c.name}（expected=${c.expected} actual=${c.actual}）`);
      else fail(`${c.name}：${c.actual}`);
    }
    console.log(`\n${summary}（${passed}/${total}）`);
    if (passed !== total) {
      process.exitCode = 1;
      console.log("\n❌ rls-shadow-audit 巡检未通过");
    } else {
      console.log("\n🎉 rls-shadow-audit 四项巡检全绿 — DB 侧监控就位");
    }
  } finally {
    await browser.close();
  }
})();
