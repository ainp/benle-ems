#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
/**
 * 课时余额提醒 UI 端到端 dev 验证（Playwright）
 *
 * 流程：
 *   1) 直接在 DB 插一条 Notification（模拟 service 触发）
 *   2) admin 登录 PC
 *   3) 断言：NotificationBell 红点显示
 *   4) 进 /notifications 列表页，断言：消息可见 + 标记已读后角标消失
 *   5) 清理测试数据
 *
 * 用法：node scripts/verify-low-balance-ui-dev.mjs
 */

import { chromium } from "playwright";
import { PrismaClient } from "@prisma/client";
import { config } from "dotenv";
config({ path: ".env.development.local" });
config({ path: ".env.development" });

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();

const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const info = (m) => console.log(`ℹ️  ${m}`);

async function main() {
  info("===== Step 0: 准备测试数据 =====");
  const adminUser = await prisma.user.findFirst({ where: { username: "admin" }, select: { id: true } });
  if (!adminUser) { fail("找不到 admin 用户"); return; }
  info(`admin userId = ${adminUser.id}`);

  // 清理历史测试数据
  await prisma.notification.deleteMany({
    where: { userId: adminUser.id, relatedId: { startsWith: "UI_VERIFY_" } },
  });

  // 插 2 条测试通知（rolling 形态 + seasonal 形态）
  const n1 = await prisma.notification.create({
    data: {
      userId: adminUser.id,
      type: "sales_low_balance",
      title: "测试学生甲（滚动班）课时仅剩 18 课时",
      body: {
        studentName: "测试学生甲",
        deliveryMode: "rolling",
        deliveryModeLabel: "滚动班",
        remainingHours: 18,
        courseName: "舞蹈课",
      },
      relatedType: "student",
      relatedId: "UI_VERIFY_001:rolling",
    },
  });
  const n2 = await prisma.notification.create({
    data: {
      userId: adminUser.id,
      type: "sales_low_balance",
      title: "测试学生甲（春秋寒暑班）课时仅剩 22 课时",
      body: {
        studentName: "测试学生甲",
        deliveryMode: "seasonal",
        deliveryModeLabel: "春秋寒暑班",
        remainingHours: 22,
        courseName: "戏剧课",
      },
      relatedType: "student",
      relatedId: "UI_VERIFY_001:seasonal",
    },
  });
  ok(`插入 2 条测试 Notification (ids: ${n1.id} / ${n2.id})`);

  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();

  try {
    info("\n===== Step 1: admin 登录 =====");
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
    await page.fill('input[type="password"]', ADMIN_PASS);
    await page.click('button[type="submit"]');
    await page.waitForURL(/\/$|dashboard|leads|orders/, { timeout: 15000 }).catch(() => {});
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    ok(`登录 admin`);

    info("\n===== Step 2: 顶栏 NotificationBell 红点 =====");
    // 等待铃铛 + 角标加载（轮询接口在 useEffect 里）
    await page.waitForTimeout(2000);
    const badge = await page.locator('button[aria-label="通知"] >> span').first().textContent().catch(() => null);
    if (badge && badge.includes("2")) ok(`红点显示未读数 = 2`);
    else fail(`红点未显示 2 (实际: ${badge})`);

    info("\n===== Step 3: 进 /notifications 列表页 =====");
    await page.goto(`${BASE}/notifications`);
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(1500);

    const titleText = await page.textContent("body");
    if (titleText.includes("滚动班") && titleText.includes("春秋寒暑班")) {
      ok(`列表页同时显示 rolling + seasonal 两条`);
    } else fail(`未同时显示两形态消息`);

    if (titleText.includes("18 课时") && titleText.includes("22 课时")) {
      ok(`课时数渲染正确`);
    } else fail(`课时数渲染不全`);

    info("\n===== Step 4: 「全部已读」按钮 =====");
    const markAllBtn = page.locator('button:has-text("全部已读")');
    if (await markAllBtn.isVisible()) {
      await markAllBtn.click();
      await page.waitForTimeout(1000);
      const unreadCountAfter = await prisma.notification.count({
        where: { userId: adminUser.id, relatedId: { startsWith: "UI_VERIFY_" }, readAt: null },
      });
      if (unreadCountAfter === 0) ok(`「全部已读」生效，DB 中 readAt 已更新`);
      else fail(`「全部已读」未生效，剩余未读 ${unreadCountAfter}`);
    } else fail(`「全部已读」按钮不可见`);

    info("\n===== Step 5: 红点消失 =====");
    await page.goto(`${BASE}/`); // 回首页触发 useEffect 重新拉 unread-count
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(2000);
    const badgeAfter = await page.locator('button[aria-label="通知"] >> span').first().textContent().catch(() => null);
    if (!badgeAfter) ok(`红点消失（unreadCount = 0）`);
    else fail(`红点仍显示: ${badgeAfter}`);

    info("\n===== Step 6: dashboard 首页站内消息卡片 =====");
    const dashboardText = await page.textContent("body");
    if (dashboardText.includes("站内消息") && dashboardText.includes("暂无未读")) {
      ok(`dashboard 首页站内消息卡片显示 "暂无未读"`);
    } else fail(`dashboard 站内消息卡片显示异常`);

  } finally {
    info("\n===== Step Cleanup =====");
    await prisma.notification.deleteMany({
      where: { userId: adminUser.id, relatedId: { startsWith: "UI_VERIFY_" } },
    });
    ok("清理测试数据");
    await browser.close();
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
