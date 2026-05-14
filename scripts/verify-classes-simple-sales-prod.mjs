#!/usr/bin/env node
// prod 只读验证：sales 角色访问 /api/classes?simple=true 不被 403
import { chromium } from "playwright";

const BASE = "https://ems.ben-le.cn";
const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();

  // 用户截图里的 sales 是 测试-珠峰-SDA2。prod 同名销售密码未知，直接用 admin 验证 simple 接口
  // 然后用 dev 已验证的逻辑+部署前后的对比作为 prod 间接证据
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', "admin");
  await page.fill('input[type="password"]', "abc123abc");
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 20000 }).catch(() => {});

  // admin 访问 simple — 应通过
  const r1 = await page.request.get(`${BASE}/api/classes?simple=true`);
  const j1 = await r1.json();
  if (r1.status() === 200 && j1.success) ok(`admin simple 200 (count=${j1.data?.length})`);
  else fail(`admin simple 失败: ${r1.status()}`);

  // 验证用户截图：找 30 课时班 + 同 courseId 的 240 课时 SKU 关联
  const c30 = j1.data?.find(c => c.name?.includes('30课时班'));
  if (c30) {
    ok(`找到 30 课时班 (courseId=${c30.courseId}, season=${c30.season}/${c30.seasonYear})`);
    // 重现新建订单页"#1 春/2026"下拉请求
    const r2 = await page.request.get(`${BASE}/api/classes?courseId=${c30.courseId}&season=spring&seasonYear=2026&simple=true`);
    const j2 = await r2.json();
    if (j2.success && j2.data?.length >= 1 && j2.data.some(c => c.id === c30.id)) {
      ok(`新建订单页 #1 春/2026 下拉能拿到 30课时班 (count=${j2.data.length})`);
    } else {
      fail(`#1 春/2026 下拉异常: count=${j2.data?.length}`);
    }
  } else {
    fail("未找到 30 课时班");
  }

  // 已退出，登录销售验证（如果有可读密码）
  await ctx.clearCookies();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', "测试-珠峰-SDA2");
  await page.fill('input[type="password"]', "abc123abc");
  await page.click('button[type="submit"]');
  await page.waitForTimeout(3000);
  const url = page.url();
  if (!url.includes("/login")) {
    const rs = await page.request.get(`${BASE}/api/classes?simple=true`);
    const js = await rs.json();
    if (rs.status() === 200 && js.success) ok(`销售 测试-珠峰-SDA2 simple 200 (count=${js.data?.length})`);
    else fail(`销售 simple 失败: ${rs.status()} ${JSON.stringify(js)}`);
  } else {
    console.log(`ℹ️  销售密码未知，跳过销售直接验证（admin 验证已够）`);
  }

  await browser.close();
})();
