#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M2.6 阶段 0 — RLS 注入机制 spike 验证（dev，go/no-go 关卡）
//
// 跑法：node scripts/verify-rls-mechanism-dev.mjs
// 前置：docker restart app-claude + /login 200（dev 容器 NODE_ENV=production 需重新 build）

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
      const r = await fetch("/api/admin/dev-test-rls-mechanism", {
        method: "POST", headers: { "content-type": "application/json" }, body: "{}",
      });
      return { status: r.status, json: await r.json().catch(() => ({})) };
    });

    if (res.status !== 200 || !res.json?.success) {
      fail(`spike 端点未返回 success：${res.status} ${JSON.stringify(res.json).slice(0, 400)}`);
      return;
    }

    const { summary, total, passed, cases } = res.json.data;
    for (const c of cases) {
      if (c.ok) ok(`${c.name}（expected=${c.expected} actual=${c.actual}）`);
      else fail(`${c.name} 失败：expected=${c.expected} actual=${c.actual}`);
    }
    console.log(`\n${summary}（${passed}/${total}）`);
    if (passed !== total) {
      process.exitCode = 1;
      console.log("\n❌ go/no-go 关卡未通过 — 机制需回退备选方案");
    } else {
      console.log("\n🎉 阶段 0 机制 spike 全绿 — go：可进阶段 1 请求上下文管线");
    }
  } finally {
    await browser.close();
  }
})();
