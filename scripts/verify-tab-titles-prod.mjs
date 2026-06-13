#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// prod 验证：
//   1. tab 栏标题不再 fallback 到「页面」（覆盖 19 条二级路径）
//   2. 站内消息「PDF 经营周报」点击后真的能下载 PDF（不再 404）

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

const CASES = [
  { path: "/notifications", title: "站内消息" },
  { path: "/reports/legacy", title: "报表归档" },
  { path: "/reports/exec", title: "公司大盘" },
  { path: "/reports/exec/campus-matrix", title: "校区对比" },
  { path: "/reports/exec/revenue-timeline", title: "收入时间线" },
  { path: "/reports/exec/anomalies", title: "对账异常" },
  { path: "/reports/exec/balance-sheet", title: "资产负债" },
  { path: "/reports/sales", title: "我的工作台" },
  { path: "/reports/sales/funnel", title: "线索漏斗" },
  { path: "/reports/sales/leaderboard", title: "业绩榜" },
  { path: "/reports/sales/renew", title: "续费率" },
  { path: "/reports/sales/visit-conversion", title: "到访转化" },
  { path: "/reports/teaching", title: "我的班级" },
  { path: "/reports/teaching/attendance", title: "出勤热力" },
  { path: "/reports/teaching/efficiency", title: "教师人效" },
  { path: "/reports/finance", title: "营收日报" },
  { path: "/reports/finance/in-flight", title: "在途资金" },
  { path: "/reports/finance/monthly", title: "月度对账" },
  { path: "/reports/finance/refund", title: "退款分析" },
];

const browser = await chromium.launch();
const ctx = await browser.newContext();
const page = await ctx.newPage();

try {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(`${BASE}/`, { timeout: 10000 });
  ok("登录成功");

  await page.evaluate(() => localStorage.removeItem("ems-tabs"));
  await page.reload();
  await page.waitForLoadState("networkidle");

  for (const { path, title } of CASES) {
    await page.goto(`${BASE}${path}`);
    await page.waitForLoadState("networkidle");
    const tabBarText = await page.locator("div.border-b.bg-muted\\/30").first().textContent({ timeout: 5000 }).catch(() => null);
    if (!tabBarText) { fail(`${path} — 未找到 tab 栏`); continue; }
    if (tabBarText.includes("页面")) { fail(`${path} — tab 栏仍出现「页面」字面量: ${tabBarText.slice(0, 200)}`); continue; }
    if (!tabBarText.includes(title)) { fail(`${path} — 期望「${title}」但 tab 栏未包含: ${tabBarText.slice(0, 200)}`); continue; }
    ok(`${path} → 「${title}」`);
  }

  // PDF 周报：拿存量历史通知的 link 实际 GET 一次（带 admin session cookie）
  console.log("--- 站内消息「PDF 经营周报」下载验证 ---");
  await page.goto(`${BASE}/notifications`);
  await page.waitForLoadState("networkidle");
  const linkHref = await page.evaluate(() => {
    // 通知页 click 通过 window.location.href = link，而 link 来自 body.link
    // 这里直接调 /api/notifications 列表接口拿 body.link 检验
    return fetch("/api/notifications?type=weekly_report_ready&pageSize=1", { credentials: "include" })
      .then((r) => r.json())
      .then((j) => j?.data?.items?.[0]?.body?.link ?? null);
  });
  if (!linkHref) { fail("未在 /api/notifications 拿到任何 weekly_report_ready 通知"); }
  else if (!linkHref.startsWith("/api/reports/exec/weekly-pdf")) {
    fail(`通知 body.link 仍未带 /api 前缀: ${linkHref}`);
  } else {
    ok(`通知 body.link 已带 /api 前缀: ${linkHref}`);
    const resp = await page.evaluate(async (href) => {
      const r = await fetch(href, { credentials: "include" });
      return { status: r.status, ct: r.headers.get("content-type"), cd: r.headers.get("content-disposition"), len: r.headers.get("content-length") };
    }, linkHref);
    if (resp.status !== 200) fail(`PDF GET 失败 status=${resp.status}`);
    else if (!resp.ct?.includes("application/pdf")) fail(`PDF GET Content-Type 异常: ${resp.ct}`);
    else if (!resp.cd?.includes("filename")) fail(`PDF GET 缺 Content-Disposition: ${resp.cd}`);
    else ok(`PDF GET 成功 200 application/pdf cd=${resp.cd}`);
  }
} finally {
  await browser.close();
}
