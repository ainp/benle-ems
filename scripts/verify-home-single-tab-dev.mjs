#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// dev 验证：首页改造后双 tab 修复
//   1. 登录后只有 1 个 tab，且不可关闭（无 × 按钮）
//   2. 切换到其他页面后再切回首页：仍只有 1 个不可关闭首页 tab
//   3. localStorage 中 ems-tabs version=3 已升级
//   4. 切到首页时 URL 自动还原到 /home/{role}

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems-dev-claude.ben-le.net";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => {
  console.log(`❌ ${m}`);
  process.exitCode = 1;
};

const browser = await chromium.launch();
const ctx = await browser.newContext();
const page = await ctx.newPage();

try {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL((url) => url.pathname === "/" || url.pathname.startsWith("/home/"), { timeout: 15000 });
  ok("登录成功");

  // 1. version migrate 检查
  await page.waitForLoadState("networkidle");
  const lsRaw = await page.evaluate(() => localStorage.getItem("ems-tabs"));
  let ls;
  try { ls = JSON.parse(lsRaw); } catch { ls = null; }
  if (!ls) fail("ems-tabs 未持久化");
  else if (ls.version !== 3) fail(`ems-tabs version 期望 3, 实际 ${ls.version}`);
  else ok(`ems-tabs version=3 已升级（migrate 已触发）`);

  // URL 真实
  const url1 = page.url();
  if (!/\/home\/(admin|campus|finance|sales|teacher|reception)$/.test(new URL(url1).pathname)) {
    fail(`登录后 URL 期望 /home/{role}, 实际 ${url1}`);
  } else {
    ok(`登录后 URL = ${new URL(url1).pathname}（真实 home 路径）`);
  }

  // 2. tab 栏只有 1 个，且不可关闭
  // Tab 栏选择器：layout/tab-bar.tsx 的 root div.border-b.bg-muted/30
  const tabBar = page.locator("div.border-b.bg-muted\\/30").first();
  await tabBar.waitFor({ state: "visible", timeout: 10000 });

  // 等 tabs 注册稳定
  await page.waitForTimeout(500);

  // 直接读 tab store 数量（最权威）
  const tabsState1 = await page.evaluate(() => {
    const raw = localStorage.getItem("ems-tabs");
    return raw ? JSON.parse(raw).state : null;
  });
  if (!tabsState1) {
    fail("无法读取 tabs state");
  } else {
    const homeTabs = tabsState1.tabs.filter((t) => t.title === "首页");
    if (homeTabs.length !== 1) {
      fail(`期望仅 1 个首页 tab, 实际 ${homeTabs.length}: ${JSON.stringify(homeTabs)}`);
    } else if (homeTabs[0].closable !== false) {
      fail(`首页 tab 应不可关闭, 实际 closable=${homeTabs[0].closable}`);
    } else if (homeTabs[0].key !== "/") {
      fail(`首页 tab key 应为 "/", 实际 "${homeTabs[0].key}"`);
    } else {
      ok(`登录后仅 1 个首页 tab (key="/", closable=false)`);
    }
    if (tabsState1.tabs.length !== 1) {
      fail(`登录后 tabs 总数期望 1, 实际 ${tabsState1.tabs.length}: ${tabsState1.tabs.map(t => t.key).join(", ")}`);
    } else {
      ok(`tabs 总数=1`);
    }
  }

  // 3. 切到 /orders 再切回首页
  await page.goto(`${BASE}/orders`);
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(300);

  // 通过 sidebar 点首页（router.push("/") → 客户端 redirect 到 /home/{role}）
  await page.locator('aside a[href="/"]').click();
  await page.waitForURL(
    (url) => /\/home\/(admin|campus|finance|sales|teacher|reception)$/.test(url.pathname),
    { timeout: 8000 }
  ).catch(() => {});
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(500);

  const url2 = page.url();
  if (!/\/home\/(admin|campus|finance|sales|teacher|reception)$/.test(new URL(url2).pathname)) {
    fail(`点首页后 URL 期望 /home/{role}, 实际 ${url2}`);
  } else {
    ok(`点首页后 URL = ${new URL(url2).pathname}（已 redirect 到真实 home 路径）`);
  }

  const tabsState2 = await page.evaluate(() => {
    const raw = localStorage.getItem("ems-tabs");
    return raw ? JSON.parse(raw).state : null;
  });
  if (tabsState2) {
    const homeTabs = tabsState2.tabs.filter((t) => t.title === "首页");
    if (homeTabs.length !== 1) {
      fail(`切回首页后仍期望 1 个首页 tab, 实际 ${homeTabs.length}: ${JSON.stringify(homeTabs)}`);
    } else {
      ok(`切回首页后仍仅 1 个首页 tab (key="/", closable=${homeTabs[0].closable})`);
    }
    // tabs 应该有首页 + orders 共 2 个
    const orderTab = tabsState2.tabs.find(t => t.key === "/orders");
    if (!orderTab) {
      fail(`/orders tab 期望存在, 当前 tabs: ${tabsState2.tabs.map(t => t.key).join(", ")}`);
    } else {
      ok(`/orders tab 正常存在 (closable=${orderTab.closable})`);
    }
  }

  // 4. tab 栏 DOM 不出现 "/home/" 字面 key 残留（双 tab bug 特征）
  const tabBarHtml = await tabBar.innerHTML();
  // 数下 "首页" 文本出现次数
  const homeOccurrences = (tabBarHtml.match(/首页/g) || []).length;
  if (homeOccurrences > 1) {
    fail(`Tab 栏 HTML 中 "首页" 文本出现 ${homeOccurrences} 次（疑似双 tab）`);
    console.log(`  HTML 片段: ${tabBarHtml.slice(0, 500)}`);
  } else {
    ok(`Tab 栏 HTML 中 "首页" 仅出现 ${homeOccurrences} 次`);
  }

  console.log("");
  if (process.exitCode) {
    console.log("❌ 验证未全绿");
  } else {
    console.log("✅ 全部断言通过");
  }
} finally {
  await browser.close();
}
