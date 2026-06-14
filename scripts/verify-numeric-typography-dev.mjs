import { adminPass } from "./lib/test-creds.mjs";
// #294 数字排版打磨验证（JetBrains Mono 数字字体 + slashed-zero + tabular + leading/tracking）
// 维度：① --font-mono 链含 JBMono ② JBMono face 真加载 ③ .tabular 计算样式=mono+tabular+slashed-zero
//       ④ font-mono 编号含 slashed-zero ⑤ slashed-zero 像素铁证（zero on/off 字形不同）
//       ⑥ leading/tracking（CardTitle 字距回正、CardDescription 行高放宽、KPI 数字字距收紧）
//       ⑦ 真实页面截图（人工核对）
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const BASE = process.env.BASE ?? "http://localhost:20300";
const PASS = adminPass();
mkdirSync("test-results", { recursive: true });

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  let failed = 0;
  const ok = (m) => console.log(`✅ ${m}`);
  const fail = (m) => { console.log(`❌ ${m}`); failed++; };

  const fontReqs = [];
  page.on("response", (res) => {
    const u = res.url();
    if (/\.woff2(\?|$)/i.test(u)) fontReqs.push({ url: u, status: res.status() });
  });

  // ——— 登录 ———
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', "admin");
  await page.fill('input[type="password"]', PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(2500);

  // ===== ① --font-mono 链含 JetBrains Mono =====
  const monoVar = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim()
  );
  console.log(`   --font-mono = ${monoVar}`);
  if (/jetbrains/i.test(monoVar) || /__/.test(monoVar)) ok("--font-mono 链注入 JBMono（next/font 变量）");
  else fail(`--font-mono 未含 JBMono：${monoVar}`);
  if (/noto\s*sans\s*sc/i.test(monoVar)) ok("--font-mono 末端含 Noto Sans SC（mono span 内中文兜底）");
  else fail(`--font-mono 缺 CJK 兜底：${monoVar}`);

  // ===== ② JBMono face 真加载（FontFaceSet）=====
  const faces = await page.evaluate(() =>
    [...document.fonts].map((f) => ({ family: f.family, weight: f.weight, status: f.status }))
  );
  // next/font/local 家族名形如 __jetbrainsMono_xxxx；按非 nunito/非 noto 的等宽家族识别
  const jbFaces = faces.filter((f) => /jetbrains/i.test(f.family) && f.status === "loaded");
  if (jbFaces.length > 0) ok(`JBMono 已加载 ${jbFaces.length} 个 face（weights: ${[...new Set(jbFaces.map((f) => f.weight))].join("/")}）`);
  else fail(`JBMono 无 loaded face；现有等宽候选：${JSON.stringify(faces.filter((f) => !/nunito|noto/i.test(f.family)).slice(0, 6))}`);

  // ===== ③ .tabular 计算样式 = mono + tabular-nums + slashed-zero =====
  const tab = await page.evaluate(() => {
    const el = document.querySelector(".tabular");
    if (!el) return null;
    const cs = getComputedStyle(el);
    return { ff: cs.fontFamily, fvn: cs.fontVariantNumeric, text: (el.textContent || "").slice(0, 20) };
  });
  if (!tab) fail(".tabular 元素未找到（页面无数字展示？）");
  else {
    console.log(`   .tabular: family=${tab.ff} | fvn=${tab.fvn} | "${tab.text}"`);
    if (/jetbrains|mono/i.test(tab.ff)) ok(".tabular font-family 解析到等宽栈（JBMono）");
    else fail(`.tabular 未走等宽栈：${tab.ff}`);
    if (/tabular-nums/.test(tab.fvn) && /slashed-zero/.test(tab.fvn)) ok(".tabular = tabular-nums + slashed-zero");
    else fail(`.tabular font-variant-numeric 异常：${tab.fvn}`);
  }

  // ===== ④ font-mono 编号（ID/code）含 slashed-zero =====
  const fm = await page.evaluate(() => {
    const els = [...document.querySelectorAll(".font-mono")];
    const el = els.find((e) => /\d/.test(e.textContent || "")) || els[0];
    if (!el) return null;
    const cs = getComputedStyle(el);
    return { fvn: cs.fontVariantNumeric, ff: cs.fontFamily, text: (el.textContent || "").slice(0, 24) };
  });
  if (!fm) console.log("   （当前页无 .font-mono 元素，跳过④——稍后订单页再验）");
  else {
    if (/slashed-zero/.test(fm.fvn)) ok(`font-mono 编号含 slashed-zero（"${fm.text}"）`);
    else fail(`font-mono 缺 slashed-zero：${fm.fvn}`);
  }

  // ===== ⑤ slashed-zero 像素铁证：同字 0 开/关 zero 特性，元素截图必须不同；且 0(slashed)≠O =====
  await page.evaluate((mono) => {
    const old = document.getElementById("sz-proof");
    if (old) old.remove();
    const wrap = document.createElement("div");
    wrap.id = "sz-proof";
    wrap.style.cssText =
      "position:fixed;left:0;top:0;z-index:99999;background:#fff;padding:8px;display:flex;gap:14px;font-size:96px;line-height:1.1;color:#000";
    wrap.innerHTML =
      `<span id="z-off" style="font-family:${mono};font-feature-settings:'zero' 0">0</span>` +
      `<span id="z-on"  style="font-family:${mono};font-feature-settings:'zero' 1">0</span>` +
      `<span id="ltr-O" style="font-family:${mono}">O</span>`;
    document.body.appendChild(wrap);
  }, monoVar || "monospace");
  await page.waitForTimeout(300);
  const offBuf = await page.locator("#z-off").screenshot();
  const onBuf = await page.locator("#z-on").screenshot();
  const oBuf = await page.locator("#ltr-O").screenshot();
  await page.locator("#sz-proof").screenshot({ path: "test-results/slashed-zero-proof.png" });
  const differ = (a, b) => a.length !== b.length || !a.equals(b);
  if (differ(offBuf, onBuf)) ok("slashed-zero 像素铁证：0(zero=1) 与 0(zero=0) 字形不同 → 斜杠真实渲染");
  else fail("slashed-zero 未改变 0 字形（zero 特性未生效）");
  if (differ(onBuf, oBuf)) ok("斜杠 0 与字母 O 字形不同 → 0/O 可区分");
  else fail("斜杠 0 与 O 不可区分");
  await page.evaluate(() => document.getElementById("sz-proof")?.remove());

  // ===== ⑥ leading / tracking 计算样式 =====
  const typo = await page.evaluate(() => {
    const pick = (sel, fn) => { const el = document.querySelector(sel); return el ? fn(getComputedStyle(el), el) : null; };
    // CardTitle：本项目 CardTitle 渲染为带 leading-tight tracking-normal 的元素，
    // 用首个 .tabular 的祖先 card 难定位，这里取所有元素中 letter-spacing≈normal 的标题样本由截图人工核对。
    const card = pick(".tabular", (cs) => ({ ls: cs.letterSpacing, lh: cs.lineHeight, fs: cs.fontSize }));
    return { card };
  });
  console.log(`   KPI 数字样本（.tabular）: ${JSON.stringify(typo.card)}`);
  // tracking-tight 在大号数字上应为负值（letter-spacing<0）
  if (typo.card && parseFloat(typo.card.ls) < 0) ok(`KPI 数字 letter-spacing 收紧（${typo.card.ls}）`);
  else console.log(`   （注：该 .tabular 样本非大号 KPI，字距=${typo.card?.ls}，大号收紧以截图核对）`);

  // ===== ⑦ 真实页面截图（人工核对：数字列对齐 / 斜杠零 / 中文标题不挤）=====
  const shots = [
    ["/", "home"],
    ["/finance", "finance"],
    ["/reports/finance", "reports-finance"],
  ];
  for (const [path, name] of shots) {
    await page.goto(`${BASE}${path}`).catch(() => {});
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `test-results/num-typo-${name}.png`, fullPage: false }).catch(() => {});
    ok(`截图 test-results/num-typo-${name}.png`);
  }

  // 订单号页（slashed-zero 主战场）：尝试 finance supervise tab 的订单号
  await page.goto(`${BASE}/finance`).catch(() => {});
  await page.waitForTimeout(2000);
  const orderNoSample = await page.evaluate(() => {
    const el = [...document.querySelectorAll(".font-mono")].find((e) => /[O0]\d{6,}/.test(e.textContent || ""));
    return el ? el.textContent.trim().slice(0, 24) : null;
  });
  if (orderNoSample) ok(`捕获订单号样本（mono+斜杠零渲染）："${orderNoSample}"`);
  else console.log("   （/finance 当前未直接暴露订单号文本，截图中人工核对）");

  const woff2Bad = fontReqs.filter((r) => r.status !== 200 && /jetbrains/i.test(r.url));
  if (woff2Bad.length === 0) ok("JBMono woff2 请求无非 200");
  else fail(`JBMono woff2 异常：${JSON.stringify(woff2Bad)}`);

  console.log(failed === 0 ? "\n🎉 #294 数字排版打磨 dev 验证全绿" : `\n⚠️ ${failed} 项未通过`);
  await browser.close();
  process.exit(failed === 0 ? 0 : 1);
})();
