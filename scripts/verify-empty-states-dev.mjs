import { adminPass } from "./lib/test-creds.mjs";
// 验证 EmptyState 组件在各页落地：用「搜索不存在的词」强制触发筛选空态，
// 断言 标题文案 + 图标 svg 渲染 + 图标圆底走 muted token（低饱和，非硬编码蓝/绿）。
import { chromium } from "playwright";

const BASE = "http://localhost:20300";
const PASS = adminPass();
const NONSENSE = "ZZZ___NO_SUCH_RECORD___QQQ";

const toRgb = (s) => (s.match(/(\d+\.?\d*)/g) || []).slice(0, 3).map(Number);
// 低饱和（接近灰）：最大通道-最小通道差很小，即 muted 灰底特征
const isLowSat = ([r, g, b]) => Math.max(r, g, b) - Math.min(r, g, b) < 24;

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  let failed = 0;
  const ok = (m) => console.log(`✅ ${m}`);
  const fail = (m) => { console.log(`❌ ${m}`); failed++; };

  // 登录
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', "admin");
  await page.fill('input[type="password"]', PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(800);

  // 通用：等待空态标题出现，校验同容器内有 svg 图标 + 圆底 muted
  async function checkEmpty(label, expectTitle) {
    const titleLoc = page.getByText(expectTitle, { exact: false }).first();
    try {
      await titleLoc.waitFor({ state: "visible", timeout: 8000 });
    } catch {
      fail(`${label}: 未出现空态标题「${expectTitle}」`);
      return;
    }
    ok(`${label}: 空态标题「${expectTitle}」已渲染`);
    // 图标圆底：EmptyState 标题的前一个兄弟 div（rounded-full bg-muted）含 svg
    const probe = await titleLoc.evaluate((el) => {
      const root = el.parentElement; // EmptyState 根容器
      const iconWrap = root?.querySelector("div"); // 第一个 div = 圆底
      const svg = iconWrap?.querySelector("svg");
      return {
        hasSvg: !!svg,
        iconBg: iconWrap ? getComputedStyle(iconWrap).backgroundColor : null,
      };
    });
    probe.hasSvg ? ok(`${label}: 图标 svg 已渲染`) : fail(`${label}: 缺图标 svg`);
    if (probe.iconBg) {
      const rgb = toRgb(probe.iconBg);
      isLowSat(rgb) ? ok(`${label}: 图标圆底走 muted 低饱和 ${probe.iconBg}`)
                    : fail(`${label}: 图标圆底疑似硬编码彩色 ${probe.iconBg}`);
    }
  }

  // 1) 订单（内联 EmptyState）
  await page.goto(`${BASE}/orders`);
  await page.waitForTimeout(500);
  await page.getByPlaceholder("搜索订单号/学生名...").fill(NONSENSE);
  await page.getByPlaceholder("搜索订单号/学生名...").press("Enter");
  await checkEmpty("orders", "没有匹配的订单");

  // 2) 学生（共享 DataTable emptyState 插槽）
  await page.goto(`${BASE}/students`);
  await page.waitForTimeout(500);
  await page.getByPlaceholder("搜索姓名或手机号...").fill(NONSENSE);
  await page.getByPlaceholder("搜索姓名或手机号...").press("Enter");
  await checkEmpty("students", "没有匹配的学生");

  // 3) 线索（共享 DataTable emptyState 插槽 + 场景分流）
  await page.goto(`${BASE}/marketing`);
  await page.waitForTimeout(500);
  await page.getByPlaceholder("搜索姓名或手机号...").fill(NONSENSE);
  await page.getByPlaceholder("搜索姓名或手机号...").press("Enter");
  await checkEmpty("marketing", "没有匹配的线索");

  // 4) 校英未选学校（首屏 onboarding 空态）—— 用空态独有描述文案定位（标题「校英」侧栏导航也有，会误匹配）
  await page.goto(`${BASE}/schoolin`);
  await checkEmpty("schoolin", "通过同校同班关系拓客");

  await browser.close();
  console.log(failed ? `\n❌ ${failed} 项未通过` : `\n✅ 全部通过`);
  process.exit(failed ? 1 : 0);
})();
