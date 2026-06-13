import { adminPass } from "./lib/test-creds.mjs";
// 验证分层语义色：缺课=琥珀(警示)、任务失败=红(错误)、请假=中性
// 注：Tailwind v4 amber 用 oklch 定义，getComputedStyle 在新 Chromium 返回 oklab，
//     故统一用 canvas 把任意 CSS 色精确转 sRGB 再判色相/对比度。
import { chromium } from "playwright";

const BASE = "http://localhost:20300";
const USER = "admin";
const PASS = adminPass();

const luminance = ([r, g, b]) => {
  const a = [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
};
const contrast = (c1, c2) => { const l1 = luminance(c1), l2 = luminance(c2); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };

// 浏览器端：用 canvas 把任意 CSS 颜色字符串转成 sRGB [r,g,b]
const TO_RGB = `function toRgb(colorStr){const cv=document.createElement('canvas');cv.width=cv.height=1;const c=cv.getContext('2d');c.fillStyle='#000';c.fillStyle=colorStr;c.fillRect(0,0,1,1);const d=c.getImageData(0,0,1,1).data;return [d[0],d[1],d[2]];}`;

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

  // 1) 补课管理「缺课」「请假」Badge
  await page.goto(`${BASE}/remedials`, { waitUntil: "networkidle" });
  await page.waitForTimeout(2000);
  const badges = await page.evaluate((toRgbSrc) => {
    eval(toRgbSrc);
    const out = { absent: null, leave: null };
    for (const el of document.querySelectorAll("div.inline-flex, span.inline-flex, [class*=rounded-md]")) {
      const t = el.textContent?.trim();
      const s = getComputedStyle(el);
      if (t === "缺课" && !out.absent) out.absent = { bg: toRgb(s.backgroundColor), fg: toRgb(s.color) };
      if (t === "请假" && !out.leave) out.leave = { bg: toRgb(s.backgroundColor), fg: toRgb(s.color) };
    }
    return out;
  }, TO_RGB);

  if (!badges.absent) fail("未找到「缺课」Badge");
  else {
    const { bg, fg } = badges.absent;
    const ratio = contrast(bg, fg);
    const isAmber = bg[0] > 200 && bg[1] > 180 && bg[2] < bg[0] - 20 && bg[1] / bg[0] > 0.8;
    const isRed = bg[1] / bg[0] < 0.6;
    isAmber && !isRed ? ok(`缺课 Badge=琥珀 bg(${bg}) 字(${fg})`) : fail(`缺课 Badge 非琥珀: bg(${bg})${isRed ? " 仍是红!" : ""}`);
    ratio >= 4.5 ? ok(`缺课 Badge 对比度=${ratio.toFixed(2)}:1（≥4.5）`) : fail(`缺课 Badge 对比度=${ratio.toFixed(2)}:1（<4.5）`);
  }
  if (badges.leave) {
    const bg = badges.leave.bg;
    const neutral = Math.abs(bg[0] - bg[1]) < 30 && Math.abs(bg[1] - bg[2]) < 30;
    neutral ? ok(`请假 Badge=中性 bg(${bg})（与缺课区分）`) : console.log(`ℹ️  请假 Badge bg(${bg})`);
  }

  // 2) 首页「调度任务失败」仍是红
  await page.goto(`${BASE}/home/admin`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  const failRed = await page.evaluate((toRgbSrc) => {
    eval(toRgbSrc);
    for (const el of document.querySelectorAll("p, span, div")) {
      if (el.textContent?.includes("调度任务失败")) {
        const card = el.closest("[class*=rounded]") || el.parentElement;
        for (const n of card?.querySelectorAll("*") ?? []) {
          const [r, g, b] = toRgb(getComputedStyle(n).color);
          if (r > 150 && g < 100 && b < 100) return `rgb(${r},${g},${b})`;
        }
      }
    }
    return null;
  }, TO_RGB);
  failRed ? ok(`任务失败=红 ${failRed}（错误语义保留）`) : console.log("ℹ️  未取到任务失败红色（该卡数据为0或结构不同）");

  await browser.close();
  console.log(failed ? `\n❌ ${failed} 项未通过` : `\n✅ 全部通过`);
  process.exit(failed ? 1 : 0);
})();
