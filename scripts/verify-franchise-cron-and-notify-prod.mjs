#!/usr/bin/env node
// M3-A 第三批 prod smoke：
//   仅验证 cron 注册 + payload 透传通路 + Bull Board 可见性
//   不实际触发月结生成（避免污染 prod 真实加盟商数据/通知）
//   触发用 periodMonth=2099-12（远未来无收入数据），cron 完成后 zero side effect
//
// 跑法：node scripts/verify-franchise-cron-and-notify-prod.mjs

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = process.env.ADMIN_PASS ?? "abc123abc";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

async function login(page) {
  await page.goto(`${BASE}/admin/login`);
  await page.waitForSelector('input[name="username"]', { timeout: 15000 });
  await page.fill('input[name="username"]', ADMIN_USER);
  await page.fill('input[name="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/admin(?!\/login)/, { timeout: 15000 });
}

async function waitForCompletedTick(page, jobName, prevCompleted, timeoutMs = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const j = await page.evaluate(async (n) => {
      const r = await fetch(`/api/admin/jobs/${n}`);
      const x = await r.json();
      return x?.data?.counts?.completed ?? 0;
    }, jobName);
    if (j > prevCompleted) return { completed: j, waitedMs: Date.now() - t0 };
    await new Promise((r) => setTimeout(r, 700));
  }
  return null;
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await ctx.newPage();
    await login(page);
    ok("Case 1 prod admin 登录成功");

    // Case 2: catalog 注册 + cron 表达式正确
    const detail = await page.evaluate(async () => {
      const r = await fetch("/api/admin/jobs/franchise-monthly-settlement");
      return { status: r.status, json: await r.json() };
    });
    if (detail.status === 200 && detail.json?.data?.schedule?.cron === "0 2 1 * *") {
      ok(`Case 2 catalog 注册：cron='0 2 1 * *' schedule.tz=${detail.json.data.schedule?.tz}`);
    } else fail(`Case 2 catalog 不可见或 schedule 异常：${JSON.stringify(detail.json?.data?.schedule)}`);

    if (detail.json?.data?.manualTriggerable === true) ok("Case 3 manualTriggerable=true（/admin/jobs 可手动触发）");
    else fail("Case 3 manualTriggerable 应为 true");

    if (detail.json?.data?.runbook?.includes("periodMonth")) {
      ok("Case 4 runbook 含「Add Job 传 payload {periodMonth:'YYYY-MM'}」补跑说明");
    } else fail(`Case 4 runbook 缺 payload 说明：${detail.json?.data?.runbook}`);

    // Case 5: /admin/jobs UI 加载
    await page.goto(`${BASE}/admin/jobs`);
    await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
    const rowVisible = await page.locator('text=franchise-monthly-settlement').first().isVisible().catch(() => false);
    if (rowVisible) ok("Case 5 /admin/jobs UI 列表显示 franchise-monthly-settlement 任务");
    else fail("Case 5 /admin/jobs UI 缺该任务行");

    // Case 6: payload 透传 — 用远未来 2099-12 避免污染 prod 数据
    const before = await page.evaluate(async () => {
      const r = await fetch("/api/admin/jobs/franchise-monthly-settlement");
      const x = await r.json();
      return x?.data?.counts?.completed ?? 0;
    });
    const runResp = await page.evaluate(async () => {
      const r = await fetch("/api/admin/jobs/franchise-monthly-settlement", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "run", payload: { periodMonth: "2099-12" } }),
      });
      return { status: r.status, json: await r.json() };
    });
    if (runResp.status === 200 && runResp.json?.data?.payload?.periodMonth === "2099-12") {
      ok(`Case 6 payload 透传 OK: jobId=${runResp.json.data.jobId} payload.periodMonth=2099-12`);
    } else fail(`Case 6 payload 透传失败：${JSON.stringify(runResp)}`);

    // Case 7: BullMQ worker 完成（远未来无数据，无副作用，但 worker 应完成 job）
    const tick = await waitForCompletedTick(page, "franchise-monthly-settlement", before);
    if (tick) ok(`Case 7 prod BullMQ worker 在 ${tick.waitedMs}ms 内完成 job（completed:${before}→${tick.completed}）`);
    else fail("Case 7 prod BullMQ worker 20s 内未完成 job — 可能 worker 死了或 redis 不通");

    await ctx.close();
  } finally {
    await browser.close();
    if (process.exitCode === 1) console.log("\n❌ M3-A 第三批 prod smoke 存在失败项");
    else console.log("\n🎉 M3-A 第三批 prod smoke 全部通过（cron 注册 + payload 透传 + Bull Board UI + worker 健康）");
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
