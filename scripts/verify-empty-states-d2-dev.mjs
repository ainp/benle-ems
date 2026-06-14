import { adminPass } from "./lib/test-creds.mjs";
// 档2 验证：新转换页空态 + 全局 animate-fade-up 入场动效 + 图标 svg + muted 低饱和圆底。
// 用「搜索不存在的词」强制触发空态，规避 dev 数据是否为空的不确定性。
import { chromium } from "playwright";

const BASE = "http://localhost:20300";
const PASS = adminPass();
const NONSENSE = "ZZZ___NO_SUCH___QQQ";

const toRgb = (s) => (s.match(/(\d+\.?\d*)/g) || []).slice(0, 3).map(Number);
const isLowSat = ([r, g, b]) => Math.max(r, g, b) - Math.min(r, g, b) < 24;

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  let failed = 0;
  const ok = (m) => console.log(`✅ ${m}`);
  const fail = (m) => { console.log(`❌ ${m}`); failed++; };

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', "admin");
  await page.fill('input[type="password"]', PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(800);

  async function checkEmpty(label, expectTitle, { wantAnim = true } = {}) {
    const titleLoc = page.getByText(expectTitle, { exact: false }).first();
    try {
      await titleLoc.waitFor({ state: "visible", timeout: 9000 });
    } catch {
      fail(`${label}: 未出现空态标题「${expectTitle}」`);
      return;
    }
    ok(`${label}: 空态标题「${expectTitle}」已渲染`);
    const probe = await titleLoc.evaluate((el) => {
      const root = el.parentElement;                 // EmptyState 根
      const iconWrap = root?.querySelector("div");    // 圆底
      const svg = iconWrap?.querySelector("svg");
      return {
        hasSvg: !!svg,
        iconBg: iconWrap ? getComputedStyle(iconWrap).backgroundColor : null,
        rootClass: root?.className || "",
      };
    });
    probe.hasSvg ? ok(`${label}: 图标 svg 已渲染`) : fail(`${label}: 缺图标 svg`);
    if (probe.iconBg) {
      const rgb = toRgb(probe.iconBg);
      isLowSat(rgb) ? ok(`${label}: 图标圆底 muted 低饱和 ${probe.iconBg}`)
                    : fail(`${label}: 圆底疑似硬编码彩色 ${probe.iconBg}`);
    }
    if (wantAnim) {
      probe.rootClass.includes("animate-fade-up")
        ? ok(`${label}: 入场动效 animate-fade-up 已挂载`)
        : fail(`${label}: 缺 animate-fade-up（rootClass=${probe.rootClass.slice(0, 60)}）`);
    }
  }

  // 1) orders 搜索强制空态（内联 EmptyState + 动效）
  await page.goto(`${BASE}/orders`);
  await page.waitForTimeout(500);
  await page.getByPlaceholder("搜索订单号/学生名...").fill(NONSENSE);
  await page.getByPlaceholder("搜索订单号/学生名...").press("Enter");
  await checkEmpty("orders", "没有匹配的订单");

  // 2) class-hours 搜索强制空态（Batch5 新转换：Clock 图标）
  await page.goto(`${BASE}/class-hours`);
  await page.waitForTimeout(500);
  await page.getByPlaceholder("按学生 ID 筛选...").fill(NONSENSE);
  await page.waitForTimeout(900);
  await checkEmpty("class-hours", "暂无课时记录");

  // 3) remedials「已安排补课」tab 搜索强制空态（Batch5：CalendarClock 图标）
  await page.goto(`${BASE}/remedials`);
  await page.waitForTimeout(500);
  await page.getByRole("tab", { name: /已安排补课/ }).click();
  await page.waitForTimeout(500);
  await page.getByPlaceholder("搜索学生姓名...").fill(NONSENSE);
  await page.waitForTimeout(900);
  await checkEmpty("remedials", "暂无补课记录");

  await browser.close();
  console.log(failed ? `\n❌ ${failed} 项未通过` : `\n✅ 档2 全部通过`);
  process.exit(failed ? 1 : 0);
})();
