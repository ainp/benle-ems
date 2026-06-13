import { adminPass } from "./lib/test-creds.mjs";
// 验证 master-detail 列表「选中态」新方案：
//   浅青绿底 + 加粗深青绿字 + 左缘品牌指示竖条(::before bg-primary) + 计数徽标点亮(实底)
import { chromium } from "playwright";

const BASE = "http://localhost:20300";
const USER = "admin";
const PASS = adminPass();

const toRgb = (s) => (s.match(/(\d+\.?\d*)/g) || []).slice(0, 3).map(Number);
const luminance = ([r, g, b]) => {
  const a = [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
};
const contrast = (c1, c2) => { const l1 = luminance(c1), l2 = luminance(c2); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };
// 深青绿 #1B796D ≈ rgb(27,121,109)
const isDeepTeal = ([r, g, b]) => Math.abs(r - 27) < 25 && Math.abs(g - 121) < 30 && Math.abs(b - 109) < 30;

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  let failed = 0;
  const ok = (m) => console.log(`✅ ${m}`);
  const fail = (m) => { console.log(`❌ ${m}`); failed++; };

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', USER);
  await page.fill('input[type="password"]', PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 20000 }).catch(() => {});

  await page.goto(`${BASE}/schoolin`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);

  // 点第一所学校
  const schoolBtns = page.locator('div.flex.w-72 button, aside ~ * button').filter({ hasText: /·/ });
  // 更稳：直接取学校列按钮（带城市·区·学段副标题）
  const firstSchool = page.locator('button:has-text("·")').first();
  await firstSchool.click();
  await page.waitForTimeout(1200);

  // 读选中学校行
  const schoolSel = await firstSchool.evaluate((el) => {
    const cs = getComputedStyle(el);
    const before = getComputedStyle(el, "::before");
    const badge = el.querySelector("div.inline-flex, [class*=rounded-md]");
    return {
      bg: cs.backgroundColor, color: cs.color, fontWeight: cs.fontWeight, position: cs.position,
      beforeBg: before.backgroundColor, beforeW: before.width, beforeContent: before.content,
      badgeBg: badge ? getComputedStyle(badge).backgroundColor : null,
    };
  });

  console.log("选中学校行:", JSON.stringify(schoolSel));
  // 1) 左竖条 ::before = 深青绿
  if (isDeepTeal(toRgb(schoolSel.beforeBg)) && schoolSel.beforeContent !== "none") ok(`学校选中左竖条=深青绿 ${schoolSel.beforeBg} (宽${schoolSel.beforeW})`);
  else fail(`学校选中左竖条异常 bg=${schoolSel.beforeBg} content=${schoolSel.beforeContent}`);
  // 2) 字重加粗
  Number(schoolSel.fontWeight) >= 600 ? ok(`学校选中字重=${schoolSel.fontWeight}(加粗)`) : fail(`学校选中字重=${schoolSel.fontWeight}(未加粗)`);
  // 3) 文字/底对比度
  { const r = contrast(toRgb(schoolSel.bg), toRgb(schoolSel.color)); r >= 4.5 ? ok(`学校选中文字对比度=${r.toFixed(2)}:1`) : fail(`学校选中文字对比度=${r.toFixed(2)}:1(<4.5)`); }
  // 4) 徽标点亮=实底深青绿
  if (schoolSel.badgeBg && isDeepTeal(toRgb(schoolSel.badgeBg))) ok(`学校选中徽标=品牌实底 ${schoolSel.badgeBg}`);
  else fail(`学校选中徽标未点亮 bg=${schoolSel.badgeBg}`);

  // 点第一个班级（用「数字+班」正则，避开顶部搜索框 placeholder 里的「班级」二字）
  await page.keyboard.press("Escape").catch(() => {});
  await page.waitForTimeout(500);
  const firstClass = page.locator("button").filter({ hasText: /\d\s*班/ }).first();
  if (await firstClass.count()) {
    await firstClass.click();
    await page.waitForTimeout(800);
    const classSel = await firstClass.evaluate((el) => {
      const cs = getComputedStyle(el);
      const before = getComputedStyle(el, "::before");
      const badge = el.querySelector("div.inline-flex, [class*=rounded-md]");
      return { fontWeight: cs.fontWeight, beforeBg: before.backgroundColor, beforeContent: before.content, badgeBg: badge ? getComputedStyle(badge).backgroundColor : null };
    });
    console.log("选中班级行:", JSON.stringify(classSel));
    isDeepTeal(toRgb(classSel.beforeBg)) && classSel.beforeContent !== "none" ? ok(`班级选中左竖条=深青绿 ${classSel.beforeBg}`) : fail(`班级选中左竖条异常 ${classSel.beforeBg}`);
    Number(classSel.fontWeight) >= 600 ? ok(`班级选中字重=${classSel.fontWeight}`) : fail(`班级选中字重=${classSel.fontWeight}`);
  } else {
    console.log("ℹ️ 该校无班级，跳过班级选中验证");
  }

  // 截图存档
  await page.screenshot({ path: "output/ui-shots/schoolin-selection-v2.png" });
  console.log("📸 output/ui-shots/schoolin-selection-v2.png");

  await browser.close();
  console.log(failed ? `\n❌ ${failed} 项未通过` : `\n✅ 全部通过`);
  process.exit(failed ? 1 : 0);
})();
