#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M2.5 批 1 销售线 withOrgScope 接入验证（dev）
//
// 端到端：建 2 个测试 org + 2 套 lead/student/visit/followUp，模拟 3 种 ctx 跑销售线 service，
// 全部断言通过 + 自动 cleanup。
//
// 跑法：node scripts/verify-m2-5-batch1-sales-dev.mjs

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  try {
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
    await page.fill('input[type="password"]', ADMIN_PASS);
    await page.click('button[type="submit"]');
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

    const meCheck = await page.evaluate(async () => {
      const r = await fetch("/api/orders?status=5&page=1&pageSize=1");
      return { status: r.status };
    });
    if (meCheck.status !== 200) {
      fail(`session 未就绪：${JSON.stringify(meCheck)}`);
      return;
    }
    ok("登录 admin（session ok）");

    const resp = await page.evaluate(async () => {
      const r = await fetch("/api/admin/dev-test-m2-5-batch1-sales", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      return { status: r.status, json: await r.json() };
    });

    if (resp.status !== 200) {
      fail(`端点调用失败：${resp.status} ${JSON.stringify(resp.json).slice(0, 500)}`);
      return;
    }
    const data = resp.json?.data;
    if (!data) {
      fail(`返回无 data：${JSON.stringify(resp.json).slice(0, 500)}`);
      return;
    }

    note(`测试数据：orgA=${data.testData.orgA} orgB=${data.testData.orgB}`);
    note(`断言总数：${data.total} 通过：${data.passed}`);

    for (const c of data.cases) {
      if (c.ok) ok(`${c.name}`);
      else fail(`${c.name}（期望 ${c.expected} / 实际 ${c.actual}）`);
    }

    if (data.allOk) {
      console.log(`\n🎉 M2.5 批 1（销售线）dev 全部 ${data.total} 项断言通过`);
    } else {
      console.log(`\n❌ ${data.total - data.passed}/${data.total} 项失败`);
    }
  } finally {
    await browser.close();
  }
})();
