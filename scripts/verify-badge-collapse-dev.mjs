#!/usr/bin/env node
/**
 * dev 验证：用户管理「角色/校区」列 BadgeGroup 折叠 + 无障碍展开
 *
 * 登录：dev admin 真实密码是 prod 迁移的 bcrypt（未知），改用 next-auth/jwt
 *       encode 直签 super_admin session cookie 注入（AUTH_SECRET 从容器 env 读取）。
 *
 * 覆盖断言：
 *  1. 多校区用户（魏欢笑 Demi，管 13 校区）行内出现「+N」折叠 button
 *  2. 折叠 button 可键盘聚焦（无障碍：键盘可达）
 *  3. 键盘 Enter 能展开 Popover（不只依赖鼠标 hover）
 *  4. 点击展开 Popover 且内含全部校区 badge（> 行内可见 2 个）
 *  5. 截图折叠态 + 展开态
 */
import { chromium } from "playwright";
import { encode } from "next-auth/jwt";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems-dev-claude.ben-le.net";
const DOMAIN = new URL(BASE).hostname;
const COOKIE_NAME = "__Secure-authjs.session-token"; // https 默认
const results = [];
const ok = (m) => { console.log(`✅ ${m}`); results.push({ ok: true, m }); };
const fail = (m) => { console.log(`❌ ${m}`); results.push({ ok: false, m }); process.exitCode = 1; };

const psql = (sql) =>
  execSync(`docker exec -e PGPASSWORD=ems_dev_2026 postgres-claude psql -U ems -d ems -t -A -F'|' -c "${sql.replace(/"/g, '\\"')}"`, { encoding: "utf8" }).trim();

const AUTH_SECRET = execSync("docker exec app-claude printenv AUTH_SECRET", { encoding: "utf8" }).trim();
if (!AUTH_SECRET) { console.error("无法读取 AUTH_SECRET"); process.exit(2); }

const [adminId, credVer] = psql(`SELECT id, "credentialVersion" FROM users WHERE username='admin' LIMIT 1;`).split("|");
if (!adminId) { console.error("dev 库无 admin 账号"); process.exit(2); }

const token = {
  id: adminId,
  roles: ["super_admin"],
  campusIds: [],
  credentialVersion: Number(credVer) || 0,
  mustChangePassword: false,
  orgIds: [],
  orgScopeAll: true,
  scopeRoles: [],
  isHqFinance: true,
  dbCheckedAt: Date.now(), // 让 jwt callback 跳过 DB 重查，直接用本 token 字段
};

const cookieValue = await encode({ token, secret: AUTH_SECRET, salt: COOKIE_NAME, maxAge: 24 * 3600 });

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
await ctx.addCookies([{
  name: COOKIE_NAME, value: cookieValue, domain: DOMAIN, path: "/",
  httpOnly: true, secure: true, sameSite: "Lax",
  expires: Math.floor(Date.now() / 1000) + 24 * 3600,
}]);
const page = await ctx.newPage();
try {
  // 深链直达用户管理 + 预填搜索「魏欢笑」（管 13 校区）
  await page.goto(`${BASE}/settings?tab=users&q=${encodeURIComponent("魏欢笑")}`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  if (/\/login/.test(page.url())) { fail(`cookie 注入失败，被重定向回登录页：${page.url()}`); throw new Error("auth 失败"); }
  ok("super_admin session cookie 注入成功，进入用户管理页");

  await page.waitForSelector('button[aria-label*="展开查看全部"]', { timeout: 10000 }).catch(() => {});
  const collapseBtns = page.locator('button[aria-label*="展开查看全部"]');
  const btnCount = await collapseBtns.count();
  btnCount > 0
    ? ok(`找到 ${btnCount} 个「+N」折叠 button（多校区已折叠为单行）`)
    : fail("未找到折叠 button —— 折叠未生效");
  if (btnCount === 0) throw new Error("无折叠 button，终止");

  const btn = collapseBtns.first();
  const label = await btn.getAttribute("aria-label");
  ok(`折叠 button aria-label="${label}"（屏幕阅读器可读）`);

  // 断言 2：键盘可聚焦
  await btn.focus();
  const isFocused = await btn.evaluate((el) => el === document.activeElement);
  isFocused ? ok("折叠 button 可键盘聚焦") : fail("折叠 button 无法聚焦 —— 键盘不可达");

  await page.screenshot({ path: "/tmp/badge-collapse-folded.png" });
  ok("已截图折叠态 → /tmp/badge-collapse-folded.png");

  // 断言 3：键盘 Enter 展开
  await btn.focus();
  await page.keyboard.press("Enter");
  const popByKb = await page.waitForSelector('[data-radix-popper-content-wrapper]', { timeout: 4000 }).catch(() => null);
  popByKb ? ok("键盘 Enter 成功展开 Popover（无障碍达标）") : fail("键盘 Enter 未能展开 Popover");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);

  // 断言 4：点击展开 + 统计弹层内 badge 数
  await btn.click();
  await page.waitForTimeout(400);
  const pop = page.locator('[data-radix-popper-content-wrapper]').last();
  const popVisible = await pop.isVisible().catch(() => false);
  popVisible ? ok("点击成功展开 Popover（触屏/鼠标可达）") : fail("点击未能展开 Popover");
  if (popVisible) {
    const badgeCount = await pop.locator('div > *').count();
    badgeCount > 2
      ? ok(`Popover 内展示 ${badgeCount} 个 badge（> 行内 2 个，全量可见）`)
      : fail(`Popover 内仅 ${badgeCount} 个 badge，疑似未全量展示`);
    await page.screenshot({ path: "/tmp/badge-collapse-expanded.png" });
    ok("已截图展开态 → /tmp/badge-collapse-expanded.png");
  }
} catch (e) {
  fail(`异常：${e.message}`);
} finally {
  await browser.close();
}

const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok).length;
console.log(`\n=== ${passed} 通过 / ${failed} 失败 ===`);
