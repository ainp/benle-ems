#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M3-A 第五批 prod smoke：加盟商运营看板（HQ 视角，零写入只读验证）
//
// 策略：
//   - 纯只读 GET，不创建任何 prod 测试夹具
//   - admin 账号（orgScopeAll=true）访问 dashboard API + UI Tab 切换
//   - 远期窗口 + 非法 payload 边界 + 字段契约
//
// 跑法：node scripts/verify-franchise-dashboard-prod.mjs

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

class CookieJar {
  constructor() { this.cookies = new Map(); }
  store(headers) {
    const lines = typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : (headers.get("set-cookie") ? [headers.get("set-cookie")] : []);
    for (const line of lines) {
      const first = line.split(";")[0];
      const idx = first.indexOf("=");
      if (idx > 0) this.cookies.set(first.slice(0, idx), first.slice(idx + 1));
    }
  }
  header() {
    return Array.from(this.cookies.entries()).map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

const jar = new CookieJar();

async function http(path, options = {}) {
  const headers = { ...(options.headers ?? {}) };
  const cookie = jar.header();
  if (cookie) headers.cookie = cookie;
  const res = await fetch(`${BASE}${path}`, { redirect: "manual", ...options, headers });
  jar.store(res.headers);
  const text = await res.text();
  let json = null;
  if (text) { try { json = JSON.parse(text); } catch {} }
  return { status: res.status, headers: res.headers, text, json };
}

async function api(path, options = {}) {
  const res = await http(path, {
    ...options,
    headers: {
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...(options.headers ?? {}),
    },
  });
  return res;
}

async function login() {
  const csrfResp = await api("/api/auth/csrf");
  const csrfToken = csrfResp.json?.csrfToken;
  if (!csrfToken) throw new Error("无法获取 CSRF token");
  const body = new URLSearchParams({
    csrfToken,
    username: ADMIN_USER,
    password: ADMIN_PASS,
    redirect: "false",
    callbackUrl: `${BASE}/admin`,
  });
  const loginResp = await http("/api/auth/callback/credentials", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  if (![200, 302].includes(loginResp.status)) {
    throw new Error(`登录失败：status=${loginResp.status}`);
  }
  const sessionResp = await api("/api/auth/session");
  if (!sessionResp.json?.user?.id) throw new Error(`登录后未拿到 session.user.id`);
  return sessionResp.json.user;
}

await (async () => {
  try {
    const user = await login();
    ok(`Case0 admin 登录成功 userId=${user.id} orgScopeAll=${user.orgScopeAll}`);

    if (user.orgScopeAll !== true) {
      fail(`admin 用户 orgScopeAll 应为 true，实际 ${user.orgScopeAll}`);
      return;
    }

    // ============ Case1 字段契约（默认窗口 = 近 12 月） ============
    {
      const r = await api(`/api/admin/franchise/dashboard`);
      if (r.status !== 200) {
        fail(`Case1 期望 200 实际 ${r.status} body=${JSON.stringify(r.json)}`);
      } else if (!r.json?.success) {
        fail(`Case1 body.success=false`);
      } else {
        const d = r.json.data;
        const kpisOk = Array.isArray(d.kpis) && d.kpis.length === 5;
        const trendOk = Array.isArray(d.revenueTrend) && d.revenueTrend.length === 12;
        const royaltyOk = Array.isArray(d.royaltyBreakdown) && d.royaltyBreakdown.length === 3
          && d.royaltyBreakdown.every((r) => ["royalty", "management_fee", "org_net"].includes(r.key));
        const statusOk = Array.isArray(d.statusDistribution);
        const top10Ok = Array.isArray(d.top10Orgs);
        const anomalyOk = Array.isArray(d.anomalyTimeline);
        const rangeOk = d.range && typeof d.range.from === "string" && typeof d.range.to === "string"
          && Array.isArray(d.range.months) && d.range.months.length === 12;
        if (kpisOk && trendOk && royaltyOk && statusOk && top10Ok && anomalyOk && rangeOk) {
          ok(`Case1 字段契约（kpis=${d.kpis.length}, trend=${d.revenueTrend.length}月, royalty=${d.royaltyBreakdown.length}片, top10=${d.top10Orgs.length}, anomaly=${d.anomalyTimeline.length}）`);
        } else {
          fail(`Case1 字段契约不齐 kpis=${kpisOk} trend=${trendOk} royalty=${royaltyOk} status=${statusOk} top10=${top10Ok} anomaly=${anomalyOk} range=${rangeOk}`);
        }
        note(`prod 当前窗口 ${d.range.from}~${d.range.to}（${d.range.months.length}月），统计 ${d.top10Orgs.length} 个有效加盟商`);
      }
    }

    // ============ Case2 远期窗口空数据 ============
    {
      const r = await api(`/api/admin/franchise/dashboard?from=2099-01&to=2099-12`);
      if (r.status !== 200) {
        fail(`Case2 期望 200 实际 ${r.status}`);
      } else {
        const d = r.json.data;
        const trendEmpty = d.revenueTrend.every((p) => p.grossCents === 0 && p.settlementCount === 0);
        const top10Empty = d.top10Orgs.length === 0;
        if (trendEmpty && top10Empty) {
          ok(`Case2 远期窗口安全空数据（trend 全 0、top10=0）`);
        } else {
          fail(`Case2 远期窗口异常 trendEmpty=${trendEmpty} top10=${d.top10Orgs.length}`);
        }
      }
    }

    // ============ Case3 非法 from=YYYY-13 拒绝 ============
    {
      const r = await api(`/api/admin/franchise/dashboard?from=2099-13&to=2099-12`);
      if (r.status === 400) {
        ok(`Case3 非法 from=2099-13 被拒（400 ${r.json?.error?.message ?? ""}）`);
      } else {
        fail(`Case3 期望 400 实际 ${r.status}`);
      }
    }

    // ============ Case4 from>to 拒绝 ============
    {
      const r = await api(`/api/admin/franchise/dashboard?from=2099-12&to=2099-01`);
      if (r.status === 400) {
        ok(`Case4 from>to 被拒（400 ${r.json?.error?.message ?? ""}）`);
      } else {
        fail(`Case4 期望 400 实际 ${r.status}`);
      }
    }

    // ============ Case5 UI Playwright：Tab 切换 ============
    {
      const browser = await chromium.launch({ headless: true });
      try {
        const ctx = await browser.newContext({
          viewport: { width: 1600, height: 1000 },
          ignoreHTTPSErrors: true,
        });
        const page = await ctx.newPage();
        await page.goto(`${BASE}/login`);
        await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
        await page.fill('input[type="password"]', ADMIN_PASS);
        await page.click('button[type="submit"]');
        await page.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => {});

        await page.goto(`${BASE}/admin/franchise/settlements`);
        await page.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => {});

        // 等待 Tabs 出现
        const dashTab = page.locator('button[role="tab"]:has-text("运营看板")');
        const tableTab = page.locator('button[role="tab"]:has-text("月结明细")');
        await dashTab.waitFor({ state: "visible", timeout: 10000 });
        await tableTab.waitFor({ state: "visible", timeout: 5000 });
        ok(`Case5 settlements 页 Tab 双 trigger 渲染（运营看板 + 月结明细）`);

        // 默认看板 tab 应已选中（HQ 视角默认 dashboard）
        const dashSelected = await dashTab.getAttribute("data-state");
        if (dashSelected === "active") {
          ok(`Case6 默认 Tab = 运营看板（data-state=active）`);
        } else {
          fail(`Case6 默认 Tab 错位 dashboard data-state=${dashSelected}`);
        }

        // 切换到月结明细，确认仍可工作（验证旧表格未被破坏）
        await tableTab.click();
        await page.waitForTimeout(500);
        const tableSelected = await tableTab.getAttribute("data-state");
        if (tableSelected === "active") {
          ok(`Case7 月结明细 Tab 切换成功`);
        } else {
          fail(`Case7 月结明细 Tab 切换失败 data-state=${tableSelected}`);
        }
      } finally {
        await browser.close();
      }
    }

    console.log("");
    console.log("──────────────────────────────────────────");
    console.log("prod smoke 完成");
  } catch (e) {
    fail(`未预期异常: ${e.message}`);
    console.error(e);
  }
})();
