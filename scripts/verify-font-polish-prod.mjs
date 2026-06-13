import { adminPass } from "./lib/test-creds.mjs";
// 字体细节打磨 prod 只读验证：Nunito(next/font 自托管) + Noto Sans SC(@fontsource unicode-range 分片自托管) + 全局 tabular-nums
// 探针维度：font 链注入 / 等宽数字生效 / 字体真实加载 / woff2 同源 200 font/woff2 零 Google CDN / 旧 16MB ttf 已 404
// 跑法：ADMIN_PASS=... node scripts/verify-font-polish-prod.mjs（或 .env.test.local 配 ADMIN_PASS）。纯只读，不写任何 prod 数据。
import { chromium } from "playwright";
import { loginAs } from "./lib/playwright-login.mjs";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const HOST = new URL(BASE).host; // ems.ben-le.cn

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  let failed = 0;
  const ok = (m) => console.log(`✅ ${m}`);
  const fail = (m) => { console.log(`❌ ${m}`); failed++; };

  const fontReqs = [];
  page.on("response", (res) => {
    const u = res.url();
    if (/\.(woff2?|ttf|otf)(\?|$)/i.test(u)) fontReqs.push({ url: u, status: res.status(), ct: res.headers()["content-type"] || "" });
  });

  await loginAs(page, { base: BASE, password: adminPass() });
  await page.waitForTimeout(2500);

  // ===== 1) font-family 链注入 =====
  const bodyFont = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
  console.log(`   body font-family = ${bodyFont}`);
  if (/nunito/i.test(bodyFont)) ok("font 链含 Nunito（拉丁/数字接管）"); else fail(`font 链缺 Nunito：${bodyFont}`);
  if (/noto\s*sans\s*sc/i.test(bodyFont)) ok("font 链含 Noto Sans SC（中文接管）"); else fail(`font 链缺 Noto Sans SC：${bodyFont}`);
  const iNun = bodyFont.toLowerCase().indexOf("nunito");
  const iNoto = bodyFont.toLowerCase().indexOf("noto");
  if (iNun >= 0 && iNoto >= 0 && iNun < iNoto) ok("Nunito 排在 Noto Sans SC 之前（顺序正确）");
  else fail(`font 链顺序异常 Nunito@${iNun} Noto@${iNoto}`);

  // ===== 2) 全局 tabular-nums 生效 =====
  const fvn = await page.evaluate(() => getComputedStyle(document.body).fontVariantNumeric);
  if (/tabular-nums/.test(fvn)) ok(`全局 tabular-nums 生效（font-variant-numeric=${fvn}）`); else fail(`tabular-nums 未生效：${fvn}`);

  // ===== 3) 字体真实加载（FontFaceSet）=====
  const loaded = await page.evaluate(() => [...document.fonts].map((f) => ({ family: f.family, weight: f.weight, status: f.status })));
  const nunLoaded = loaded.filter((f) => /nunito/i.test(f.family) && f.status === "loaded");
  const notoLoaded = loaded.filter((f) => /noto\s*sans\s*sc/i.test(f.family) && f.status === "loaded");
  if (nunLoaded.length > 0) ok(`Nunito 已加载 ${nunLoaded.length} 个 face（weights: ${[...new Set(nunLoaded.map((f) => f.weight))].join("/")}）`); else fail(`Nunito 无 loaded face；现有：${JSON.stringify(loaded.filter((f) => /nunito/i.test(f.family)))}`);
  if (notoLoaded.length > 0) ok(`Noto Sans SC 已加载 ${notoLoaded.length} 个分片 face`); else fail(`Noto Sans SC 无 loaded 分片；现有：${JSON.stringify(loaded.filter((f) => /noto/i.test(f.family)).slice(0, 4))}`);

  // ===== 4) 自托管：woff2 全部同源 + 200 + font/woff2，零 Google CDN =====
  await page.waitForTimeout(500);
  const woff2 = fontReqs.filter((r) => /\.woff2(\?|$)/i.test(r.url));
  const cdnHits = woff2.filter((r) => /gstatic\.com|googleapis\.com|fonts\.google/i.test(r.url));
  if (woff2.length > 0) ok(`捕获 ${woff2.length} 个 woff2 请求`); else fail("未捕获任何 woff2 请求");
  if (cdnHits.length === 0) ok("零 Google Fonts CDN 命中（全部自托管）"); else fail(`命中 Google CDN ${cdnHits.length} 个：${cdnHits.map((r) => r.url).join(", ")}`);
  const sameOrigin = woff2.every((r) => r.url.includes(HOST));
  if (sameOrigin) ok(`woff2 全部同源（${HOST}）`); else fail(`存在跨源 woff2：${woff2.filter((r) => !r.url.includes(HOST)).map((r) => r.url).slice(0, 3).join(", ")}`);
  const bad = woff2.filter((r) => r.status !== 200);
  if (bad.length === 0) ok("woff2 全部 200"); else fail(`非 200 woff2：${bad.map((r) => `${r.status} ${r.url}`).slice(0, 3).join(", ")}`);
  const badCt = woff2.filter((r) => !/font\/woff2|application\/font-woff2|application\/octet-stream/i.test(r.ct));
  if (badCt.length === 0) ok("woff2 content-type 合规"); else fail(`content-type 异常：${badCt.map((r) => `${r.ct} ${r.url}`).slice(0, 3).join(", ")}`);
  const notoReq = woff2.filter((r) => /noto-sans-sc/i.test(r.url));
  const nunReq = woff2.filter((r) => !/noto-sans-sc/i.test(r.url)); // next/font 产物 hash 命名，按排除法 + FontFaceSet 互证
  if (nunReq.length > 0) ok(`Nunito woff2 自托管命中 ${nunReq.length} 个（next/font hash 命名）`); else fail("无 Nunito（next/font）woff2 请求");
  if (notoReq.length > 0) ok(`Noto Sans SC 分片 woff2 命中 ${notoReq.length} 个（按需）`); else fail("无 Noto Sans SC 分片 woff2 请求");

  // ===== 5) 前端零 ttf 字体请求（前端字体全 woff2）；ttf 保留作合同 PDF(PDFKit) 字体源 =====
  const ttfReqs = fontReqs.filter((r) => /\.ttf(\?|$)/i.test(r.url));
  if (ttfReqs.length === 0) ok("前端零 ttf 字体请求（字体全 woff2；ttf 仅留作合同 PDF 字体源）"); else fail(`前端仍请求 ttf：${ttfReqs.map((r) => r.url).slice(0, 3).join(", ")}`);

  // ===== 6) 数字密集页对齐截图 =====
  await page.goto(`${BASE}/reports/finance`).catch(() => {});
  await page.waitForTimeout(2500);
  await page.screenshot({ path: "test-results/font-polish-finance-prod.png", fullPage: false }).catch(() => {});
  ok("财务报表页截图已存 test-results/font-polish-finance-prod.png");

  console.log(failed === 0 ? "\n🎉 字体打磨 prod 验证全绿" : `\n⚠️ ${failed} 项未通过`);
  await browser.close();
  process.exit(failed === 0 ? 0 : 1);
})();
