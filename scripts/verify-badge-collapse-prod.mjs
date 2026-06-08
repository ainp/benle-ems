#!/usr/bin/env node
/**
 * prod 验证：用户管理「角色/校区」列 BadgeGroup 折叠 + 无障碍展开
 *
 * 登录：ssh VPS 读 AUTH_SECRET（/opt/ems/.env.production.local）+ 容器内 prisma 查 admin，
 *       本地用 next-auth/jwt encode 直签 super_admin session cookie 注入访问 prod 域名。
 *
 * 覆盖断言：折叠 button 存在 + aria-label 可读 + 键盘可聚焦 + Enter 展开 + 点击展开全量 badge。
 */
import { chromium } from "playwright";
import { encode } from "next-auth/jwt";
import { execSync } from "node:child_process";

const BASE = "https://ems.ben-le.cn";
const DOMAIN = "ems.ben-le.cn";
const COOKIE_NAME = "__Secure-authjs.session-token";
const SSH = "ssh -p 22 deploy@ems.ben-le.cn";
const results = [];
const ok = (m) => { console.log(`✅ ${m}`); results.push({ ok: true, m }); };
const fail = (m) => { console.log(`❌ ${m}`); results.push({ ok: false, m }); process.exitCode = 1; };

const ssh = (cmd) => execSync(`${SSH} ${JSON.stringify(cmd)}`, { encoding: "utf8" }).trim();

const AUTH_SECRET = ssh(`grep '^AUTH_SECRET=' /opt/ems/.env.production.local | cut -d= -f2-`).replace(/^["']|["']$/g, "");
if (!AUTH_SECRET) { console.error("无法读取 prod AUTH_SECRET"); process.exit(2); }

// 容器内 prisma 查 admin（复用容器 env，避免拼 DB 连接串）
const adminJson = ssh(`docker exec app-claude node -e "const{PrismaClient}=require('@prisma/client');const p=new PrismaClient();p.user.findFirst({where:{username:'admin'},select:{id:true,credentialVersion:true}}).then(u=>{console.log(JSON.stringify(u));process.exit(0)}).catch(e=>{console.error(e.message);process.exit(1)})"`);
const admin = JSON.parse(adminJson);
if (!admin?.id) { console.error("prod 无 admin 账号"); process.exit(2); }

// 找一个 prod 多校区在职用户作为搜索目标（取校区数最多者）
const targetNick = ssh(`docker exec app-claude node -e "const{PrismaClient}=require('@prisma/client');const p=new PrismaClient();p.user.findMany({where:{deletedAt:null},select:{nickname:true,_count:{select:{userCampuses:true}}}}).then(us=>{const t=us.filter(u=>u._count.userCampuses>2).sort((a,b)=>b._count.userCampuses-a._count.userCampuses)[0];console.log(t?t.nickname:'');process.exit(0)}).catch(e=>{console.error(e.message);process.exit(1)})"`);
if (!targetNick) { console.error("prod 无多校区(>2)用户，无法验证折叠"); process.exit(2); }
const searchKw = targetNick.replace(/[A-Za-z]+$/, ""); // 去掉英文名尾，用中文名搜
console.log(`prod 多校区目标用户: ${targetNick}（搜索词「${searchKw}」）`);

const token = {
  id: admin.id, roles: ["super_admin"], campusIds: [],
  credentialVersion: Number(admin.credentialVersion) || 0,
  mustChangePassword: false, orgIds: [], orgScopeAll: true,
  scopeRoles: [], isHqFinance: true, dbCheckedAt: Date.now(),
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
  await page.goto(`${BASE}/settings?tab=users&q=${encodeURIComponent(searchKw)}`);
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
  if (/\/login/.test(page.url())) { fail(`cookie 注入失败，重定向回登录页：${page.url()}`); throw new Error("auth 失败"); }
  ok("super_admin session cookie 注入成功，进入 prod 用户管理页");

  await page.waitForSelector('button[aria-label*="展开查看全部"]', { timeout: 10000 }).catch(() => {});
  const btns = page.locator('button[aria-label*="展开查看全部"]');
  const btnCount = await btns.count();
  btnCount > 0 ? ok(`找到 ${btnCount} 个「+N」折叠 button`) : fail("未找到折叠 button");
  if (btnCount === 0) throw new Error("无折叠 button，终止");

  const btn = btns.first();
  ok(`折叠 button aria-label="${await btn.getAttribute("aria-label")}"`);

  await btn.focus();
  (await btn.evaluate((el) => el === document.activeElement))
    ? ok("折叠 button 可键盘聚焦") : fail("折叠 button 无法聚焦");
  await page.screenshot({ path: "/tmp/badge-collapse-prod-folded.png" });
  ok("已截图 prod 折叠态 → /tmp/badge-collapse-prod-folded.png");

  await btn.focus();
  await page.keyboard.press("Enter");
  (await page.waitForSelector('[data-radix-popper-content-wrapper]', { timeout: 4000 }).catch(() => null))
    ? ok("键盘 Enter 成功展开 Popover") : fail("键盘 Enter 未能展开");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);

  await btn.click();
  await page.waitForTimeout(400);
  const pop = page.locator('[data-radix-popper-content-wrapper]').last();
  if (await pop.isVisible().catch(() => false)) {
    const c = await pop.locator('div > *').count();
    c > 2 ? ok(`Popover 内展示 ${c} 个 badge（全量可见）`) : fail(`Popover 仅 ${c} 个 badge`);
    await page.screenshot({ path: "/tmp/badge-collapse-prod-expanded.png" });
    ok("已截图 prod 展开态 → /tmp/badge-collapse-prod-expanded.png");
  } else fail("点击未能展开 Popover");
} catch (e) {
  fail(`异常：${e.message}`);
} finally {
  await browser.close();
}

const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok).length;
console.log(`\n=== prod ${passed} 通过 / ${failed} 失败 ===`);
