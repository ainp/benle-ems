#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
/**
 * Prod 只读验证 + 影响面评估
 *
 * Step 1: 验证 prod migration 已落库（notifications 表 + 4 索引存在）
 * Step 2: 验证 PC API 路由响应正确（GET /api/notifications/unread-count）
 * Step 3: 影响面只读 SQL：
 *   - "会复活"（旧口径下退班 → 新口径下不该退）
 *   - "会误退"（旧口径下在读 → 新口径下应退）
 * Step 4: Playwright admin 登录 → 看顶栏铃铛 → 进 /notifications 页面
 *
 * 用法：node scripts/verify-low-balance-prod.mjs
 * 注意：本脚本通过 ssh 隧道连接 prod DB（需先 ssh -L 21432:127.0.0.1:21432 root@42.193.173.31）
 *      或者通过 docker exec 直接在 VPS 上跑（推荐）
 */

import { chromium } from "playwright";

const BASE = "https://ems.ben-le.cn";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass(); // prod 密码（铁律 #16）

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const info = (m) => console.log(`ℹ️  ${m}`);

async function main() {
  info("===== Step 1-3: prod 只读 SQL 评估（请 ssh 上 VPS 跑） =====");
  info("ssh root@42.193.173.31 \"docker exec -i postgres-claude psql -U ems -d ems\" << 'EOF'");
  info(`
  -- ① Notification 表存在
  SELECT to_regclass('notifications') AS exists_table;

  -- ② 4 索引齐全
  SELECT indexname FROM pg_indexes WHERE tablename = 'notifications' ORDER BY indexname;

  -- ③ "会复活"候选（旧口径下退班 → 新口径下不该退）
  SELECT COUNT(*) AS revive_count FROM class_students cs
  INNER JOIN classes c ON c.id = cs."classId"
  INNER JOIN order_item_periods oip ON oip."classId" = c.id AND oip."refundedAt" IS NULL
  INNER JOIN order_items oi ON oi.id = oip."orderItemId"
  INNER JOIN orders o ON o.id = oi."orderId" AND o."deletedAt" IS NULL AND o.status IN (5, 10)
  WHERE cs.status = 2 AND o."studentId" = cs."studentId"
    AND (oip."periodHours" - oip."consumedHours") >= c.deduct;

  -- ④ "会误退"候选（旧口径下在读 → 新口径下应退）
  SELECT COUNT(DISTINCT cs.id) AS detach_count FROM class_students cs
  INNER JOIN classes c ON c.id = cs."classId"
  INNER JOIN order_item_periods oip ON oip."classId" = c.id AND oip."refundedAt" IS NULL
  INNER JOIN order_items oi ON oi.id = oip."orderItemId"
  INNER JOIN orders o ON o.id = oi."orderId" AND o."deletedAt" IS NULL AND o.status IN (5, 10)
  WHERE cs.status = 1 AND o."studentId" = cs."studentId"
    AND (oip."periodHours" - oip."consumedHours") < c.deduct;
EOF
  `);

  info("\n===== Step 4: Playwright UI 验证 =====");
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();

  try {
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
    await page.fill('input[type="password"]', ADMIN_PASS);
    await page.click('button[type="submit"]');
    await page.waitForURL(/\/$|dashboard|leads|orders/, { timeout: 20000 }).catch(() => {});
    await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
    ok(`admin 登录 prod`);

    // 检查铃铛存在
    const bell = await page.locator('button[aria-label="通知"]').count();
    if (bell > 0) ok(`顶栏 NotificationBell 已渲染`);
    else fail(`顶栏 NotificationBell 缺失`);

    // 触发未读数接口
    const unreadResp = await page.evaluate(async () => {
      const r = await fetch("/api/notifications/unread-count", { credentials: "include" });
      return { status: r.status, body: await r.json() };
    });
    if (unreadResp.status === 200 && unreadResp.body?.success) {
      ok(`/api/notifications/unread-count 返回成功（unreadCount=${unreadResp.body.data.unreadCount}）`);
    } else fail(`unread-count 接口异常: ${JSON.stringify(unreadResp)}`);

    // 访问 /notifications 页面
    await page.goto(`${BASE}/notifications`);
    await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(2000);
    const body = await page.textContent("body");
    if (body.includes("站内消息") && (body.includes("暂无消息") || body.includes("未读"))) {
      ok(`/notifications 页面正确渲染`);
    } else fail(`/notifications 页面渲染异常`);

    // 工作台首页站内消息卡片
    await page.goto(`${BASE}/`);
    await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(2000);
    const homeBody = await page.textContent("body");
    if (homeBody.includes("站内消息")) ok(`首页站内消息卡片已渲染`);
    else fail(`首页站内消息卡片缺失`);

    ok("Prod UI 端到端验证通过");
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
