import { adminPass } from "./lib/test-creds.mjs";
// 验证 CLASS_STATUS「已结课」终态色：由红 destructive → 灰 muted（归档退后态）
// 判色统一用 canvas 转 sRGB（同 verify-semantic-color-dev.mjs，规避 oklab 差异）
import { chromium } from "playwright";

const BASE = "http://localhost:20300";
const USER = "admin";
const PASS = adminPass();

const luminance = ([r, g, b]) => {
  const a = [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
};
const contrast = (c1, c2) => { const l1 = luminance(c1), l2 = luminance(c2); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };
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

  // 在当前页找第一个「已结课」徽标的 bg/fg
  const grabFinished = (toRgbSrc) =>
    page.evaluate((src) => {
      eval(src);
      let count = 0, finished = null;
      for (const el of document.querySelectorAll("div.inline-flex, span.inline-flex, [class*=rounded-md]")) {
        if (el.textContent?.trim() === "已结课") {
          count++;
          const s = getComputedStyle(el);
          if (!finished) finished = { bg: toRgb(s.backgroundColor), fg: toRgb(s.color) };
        }
      }
      return { count, finished };
    }, toRgbSrc);

  const assertMuted = (where, g) => {
    if (!g.finished) { fail(`${where}：未找到「已结课」Badge`); return; }
    const { bg, fg } = g.finished;
    const ratio = contrast(bg, fg);
    const isRed = bg[0] > 120 && bg[1] / bg[0] < 0.6;               // destructive 红特征
    const isLightGrey = bg[0] > 200 && bg[1] > 200 && bg[2] > 200 && (Math.max(...bg) - Math.min(...bg)) < 40; // muted 灰
    console.log(`ℹ️  ${where}：命中 ${g.count} 个；样本 bg(${bg}) fg(${fg})`);
    isRed ? fail(`${where}：仍是红 destructive! bg(${bg})`) : ok(`${where}：非红（脱离 destructive）`);
    isLightGrey ? ok(`${where}：浅灰 muted bg(${bg})（归档退后态）`) : fail(`${where}：非浅灰 muted bg(${bg})`);
    ratio >= 4.5 ? ok(`${where}：对比度=${ratio.toFixed(2)}:1（≥4.5）`) : fail(`${where}：对比度=${ratio.toFixed(2)}:1（<4.5）`);
  };

  // A) 列表页（types.ts）：搜「2024暑」过滤出已结课批次
  await page.goto(`${BASE}/classes`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1000);
  await page.fill('input[placeholder*="搜索班级"]', "2024暑");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(2500);
  assertMuted("列表页", await grabFinished(TO_RGB));
  await page.screenshot({ path: "/tmp/class-status-list.png" });

  // B) 详情页（class-detail-types.ts）：直达一个 status=3 班级
  await page.goto(`${BASE}/classes/${process.env.FINISHED_CLASS_ID}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(2000);
  assertMuted("详情页", await grabFinished(TO_RGB));
  await page.screenshot({ path: "/tmp/class-status-detail.png" });
  console.log("📸 截图: /tmp/class-status-list.png + /tmp/class-status-detail.png");

  await browser.close();
  console.log(failed ? `\n❌ ${failed} 项未通过` : `\n✅ 全部通过`);
  process.exit(failed ? 1 : 0);
})();
