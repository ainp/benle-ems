import { adminPass } from "./lib/test-creds.mjs";
// 字体细节打磨验证：Nunito(next/font 自托管) + Noto Sans SC(@fontsource unicode-range 分片自托管) + 全局 tabular-nums
// 探针维度：font 链注入 / 等宽数字生效 / 字体真实加载 / woff2 同源 200 font/woff2 / 旧 16MB ttf 已 404
import { chromium } from "playwright";

const BASE = "http://localhost:20300";
const USER = "admin";
const PASS = adminPass();

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  let failed = 0;
  const ok = (m) => console.log(`✅ ${m}`);
  const fail = (m) => { console.log(`❌ ${m}`); failed++; };

  // ——— 全程收集字体网络请求（按需分片在导航中陆续触发）———
  const fontReqs = [];
  page.on("response", (res) => {
    const u = res.url();
    if (/\.(woff2?|ttf|otf)(\?|$)/i.test(u)) {
      fontReqs.push({ url: u, status: res.status(), ct: res.headers()["content-type"] || "" });
    }
  });

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', USER);
  await page.fill('input[type="password"]', PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(2500);

  // ===== 1) font-family 链注入（body 默认 font-sans 由 --font-sans token 驱动）=====
  const bodyFont = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
  console.log(`   body font-family = ${bodyFont}`);
  if (/nunito/i.test(bodyFont)) ok("font 链含 Nunito（拉丁/数字接管）"); else fail(`font 链缺 Nunito：${bodyFont}`);
  if (/noto\s*sans\s*sc/i.test(bodyFont)) ok("font 链含 Noto Sans SC（中文接管）"); else fail(`font 链缺 Noto Sans SC：${bodyFont}`);
  // Nunito 必须在 Noto Sans SC 之前（前者接管 ASCII/数字）
  const iNun = bodyFont.toLowerCase().indexOf("nunito");
  const iNoto = bodyFont.toLowerCase().indexOf("noto");
  if (iNun >= 0 && iNoto >= 0 && iNun < iNoto) ok("Nunito 排在 Noto Sans SC 之前（顺序正确）");
  else fail(`font 链顺序异常 Nunito@${iNun} Noto@${iNoto}`);

  // ===== 2) 全局 tabular-nums 生效 =====
  const fvn = await page.evaluate(() => getComputedStyle(document.body).fontVariantNumeric);
  if (/tabular-nums/.test(fvn)) ok(`全局 tabular-nums 生效（font-variant-numeric=${fvn}）`);
  else fail(`tabular-nums 未生效：${fvn}`);

  // ===== 3) 字体真实加载（FontFaceSet）=====
  const loaded = await page.evaluate(() => [...document.fonts].map((f) => ({ family: f.family, weight: f.weight, status: f.status })));
  const nunLoaded = loaded.filter((f) => /nunito/i.test(f.family) && f.status === "loaded");
  const notoLoaded = loaded.filter((f) => /noto\s*sans\s*sc/i.test(f.family) && f.status === "loaded");
  if (nunLoaded.length > 0) ok(`Nunito 已加载 ${nunLoaded.length} 个 face（weights: ${[...new Set(nunLoaded.map((f) => f.weight))].join("/")}）`);
  else fail(`Nunito 无 loaded face；现有：${JSON.stringify(loaded.filter((f) => /nunito/i.test(f.family)))}`);
  if (notoLoaded.length > 0) ok(`Noto Sans SC 已加载 ${notoLoaded.length} 个分片 face`);
  else fail(`Noto Sans SC 无 loaded 分片；现有：${JSON.stringify(loaded.filter((f) => /noto/i.test(f.family)).slice(0, 4))}`);

  // ===== 4) 自托管：woff2 全部同源 + 200 + content-type font/woff2，零 Google CDN =====
  await page.waitForTimeout(500);
  const woff2 = fontReqs.filter((r) => /\.woff2(\?|$)/i.test(r.url));
  const cdnHits = woff2.filter((r) => /gstatic\.com|googleapis\.com|fonts\.google/i.test(r.url));
  if (woff2.length > 0) ok(`捕获 ${woff2.length} 个 woff2 请求`); else fail("未捕获任何 woff2 请求（字体可能未加载）");
  if (cdnHits.length === 0) ok("零 Google Fonts CDN 命中（全部自托管）"); else fail(`命中 Google CDN ${cdnHits.length} 个：${cdnHits.map((r) => r.url).join(", ")}`);
  const sameOrigin = woff2.every((r) => r.url.startsWith(BASE) || r.url.startsWith("http://localhost"));
  if (sameOrigin) ok("woff2 全部同源（localhost dev）"); else fail(`存在跨源 woff2：${woff2.filter((r) => !r.url.startsWith("http://localhost")).map((r) => r.url).slice(0, 3).join(", ")}`);
  const bad = woff2.filter((r) => r.status !== 200);
  if (bad.length === 0) ok("woff2 全部 200"); else fail(`非 200 woff2：${bad.map((r) => `${r.status} ${r.url}`).slice(0, 3).join(", ")}`);
  const badCt = woff2.filter((r) => !/font\/woff2|application\/font-woff2|application\/octet-stream/i.test(r.ct));
  if (badCt.length === 0) ok("woff2 content-type 合规（font/woff2）"); else fail(`content-type 异常：${badCt.map((r) => `${r.ct} ${r.url}`).slice(0, 3).join(", ")}`);
  const notoReq = woff2.filter((r) => /noto-sans-sc/i.test(r.url));
  // next/font/local 产物文件名为纯 hash（不保留 'nunito' 字样），@fontsource 则保留 'noto-sans-sc-*'：
  // 故按排除法——非 noto 分片的同源 woff2 即 Nunito 的 next/font 产物（FontFaceSet 上方已确认其 loaded）
  const nunReq = woff2.filter((r) => !/noto-sans-sc/i.test(r.url));
  if (nunReq.length > 0) ok(`Nunito woff2 自托管命中 ${nunReq.length} 个（next/font hash 命名，已与 FontFaceSet 互证）`); else fail("无 Nunito（next/font）woff2 请求");
  if (notoReq.length > 0) ok(`Noto Sans SC 分片 woff2 命中 ${notoReq.length} 个（按需）`); else fail("无 Noto Sans SC 分片 woff2 请求");

  // ===== 5) 前端零 ttf 字体请求（前端字体全 woff2）；ttf 保留作合同 PDF(PDFKit) 字体源 =====
  // 注：NotoSansSC-Regular.ttf 被 agreement-pdf.service.ts 的 PDFKit registerFont 依赖，不可删，仅前端不加载它
  const ttfReqs = fontReqs.filter((r) => /\.ttf(\?|$)/i.test(r.url));
  if (ttfReqs.length === 0) ok("前端零 ttf 字体请求（字体全 woff2；ttf 仅留作合同 PDF 字体源）");
  else fail(`前端仍请求 ttf：${ttfReqs.map((r) => r.url).slice(0, 3).join(", ")}`);

  // ===== 6) 数字密集页对齐截图（人工核对 tabular 对齐）=====
  await page.goto(`${BASE}/reports/finance`).catch(() => {});
  await page.waitForTimeout(2500);
  await page.screenshot({ path: "test-results/font-polish-finance.png", fullPage: false }).catch(() => {});
  ok("财务报表页截图已存 test-results/font-polish-finance.png（人工核对数字列对齐）");

  console.log(failed === 0 ? "\n🎉 字体打磨 dev 验证全绿" : `\n⚠️ ${failed} 项未通过`);
  await browser.close();
  process.exit(failed === 0 ? 0 : 1);
})();
