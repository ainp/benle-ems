#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证（dev）：首页 M1 基础设施
//
// 验证项：
//   1) admin 登录 → 访问 / → redirect 到 /home/admin
//   2) test_sales 登录 → 访问 / → redirect 到 /home/sales
//   3) test_teacher 登录 → 访问 / → redirect 到 /home/teacher
//   4) /api/home/summary?role=xxx 对各角色返回 200 + role 字段匹配 + data 结构存在
//   5) /home/{role} 页面渲染出标题「你好，xxx！」
//   6) admin 强制访问 /home/admin OK；test_sales 通过 ?role=admin 访问 / 被降级回 /home/sales（非 super_admin 不可看 admin）
//   7) /api/home/summary?role=admin 对非 super_admin 返回 403

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();
const SALES_USER = process.env.SALES_USER ?? "test_sales";
const SALES_PASS = process.env.SALES_PASS ?? "abc123";
const TEACHER_USER = process.env.TEACHER_USER ?? "test_teacher";
const TEACHER_PASS = process.env.TEACHER_PASS ?? "abc123";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

async function login(page, user, pass) {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', user);
  await page.fill('input[type="password"]', pass);
  await page.click('button[type="submit"]');
  await page.waitForURL((url) => !url.toString().includes("/login"), { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
}

async function verifyRedirect(browser, user, pass, expectedRole) {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  try {
    await login(page, user, pass);
    await page.goto(`${BASE}/`);
    await page.waitForURL(new RegExp(`/home/${expectedRole}$`), { timeout: 10000 }).catch(() => {});
    const url = page.url();
    if (url.endsWith(`/home/${expectedRole}`)) {
      ok(`${user} 登录后访问 / → redirect 到 /home/${expectedRole}`);
    } else {
      fail(`${user} 访问 / 期望 /home/${expectedRole}，实际 ${url}`);
    }

    // 验证标题渲染
    const headerExists = await page.locator('h1:has-text("你好")').count();
    if (headerExists > 0) {
      ok(`${user} 首页 H1「你好，xxx！」已渲染`);
    } else {
      fail(`${user} 首页 H1 未渲染`);
    }

    // 验证 summary API
    const summary = await page.evaluate(async (role) => {
      const r = await fetch(`/api/home/summary?role=${role}`);
      return { status: r.status, body: await r.json().catch(() => null) };
    }, expectedRole);
    if (summary.status === 200 && summary.body?.success && summary.body.data?.role === expectedRole) {
      ok(`${user} /api/home/summary?role=${expectedRole} 200 返回 role=${expectedRole}`);
    } else {
      fail(`${user} summary API 异常：${JSON.stringify(summary).slice(0, 300)}`);
    }

    return ctx;
  } finally {
    await ctx.close();
  }
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    note(`BASE=${BASE}`);

    // ====== 1-3) 三角色 redirect + 标题 + summary API ======
    await verifyRedirect(browser, ADMIN_USER, ADMIN_PASS, "admin");
    await verifyRedirect(browser, SALES_USER, SALES_PASS, "sales");
    await verifyRedirect(browser, TEACHER_USER, TEACHER_PASS, "teacher");

    // ====== 4) 非 super_admin 通过 ?role=admin 不应进入 admin 视图 ======
    const ctx2 = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page2 = await ctx2.newPage();
    await login(page2, SALES_USER, SALES_PASS);
    await page2.goto(`${BASE}/?role=admin`);
    await page2.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    const url2 = page2.url();
    if (url2.includes("/home/sales")) {
      ok(`test_sales ?role=admin 被降级到 /home/sales（防越权 redirect）`);
    } else {
      fail(`test_sales ?role=admin 异常 URL：${url2}`);
    }
    // API 端 admin role 守卫
    const guard = await page2.evaluate(async () => {
      const r = await fetch(`/api/home/summary?role=admin`);
      return { status: r.status, body: await r.json().catch(() => null) };
    });
    if (guard.status === 403) {
      ok(`test_sales 调 /api/home/summary?role=admin 被 403 拒绝（API 守卫）`);
    } else {
      fail(`test_sales 调 admin summary 期望 403，实际 ${guard.status} ${JSON.stringify(guard.body).slice(0, 200)}`);
    }
    await ctx2.close();

    // ====== 5) 30s 缓存命中验证（同 key 连续两次，第二次必命中） ======
    const ctx3 = await browser.newContext();
    const page3 = await ctx3.newPage();
    await login(page3, ADMIN_USER, ADMIN_PASS);
    await page3.evaluate(async () => { await fetch(`/api/home/summary?role=admin`); });
    const second = await page3.evaluate(async () => {
      const r = await fetch(`/api/home/summary?role=admin`);
      return await r.json();
    });
    if (second?.data?.meta?.cached === true) {
      ok(`30s 微缓存命中：第二次 cached=true（meta.generatedAt=${second.data.meta.generatedAt}）`);
    } else {
      fail(`缓存未命中 second=${JSON.stringify(second?.data?.meta)}`);
    }
    await ctx3.close();

    // ====== 6) 直接访问 /home/{role} 不经过 / 也能渲染 ======
    const ctx4 = await browser.newContext();
    const page4 = await ctx4.newPage();
    await login(page4, ADMIN_USER, ADMIN_PASS);
    await page4.goto(`${BASE}/home/finance`);
    await page4.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    const financeHeader = await page4.locator('h1:has-text("你好")').count();
    if (financeHeader > 0 && page4.url().endsWith("/home/finance")) {
      ok(`admin 直接访问 /home/finance 可见首页（管理层可看其他视角）`);
    } else {
      fail(`admin 直接访问 /home/finance 异常：url=${page4.url()} headerCount=${financeHeader}`);
    }
    await ctx4.close();

    console.log("\n===== 总结 =====");
    if (process.exitCode) console.log("❌ 部分验证失败"); else console.log("✅ 所有 M1 验证通过");
  } finally {
    await browser.close();
  }
})();
