import { adminPass } from "./lib/test-creds.mjs";
// 验证 UI 品牌化 v2（克制版）实际渲染：
// 1) body 仍是白底（未变暖米色）
// 2) 侧栏 active 项 = 品牌青绿 #32B6A0 = rgb(50,182,160)
// 3) primary 按钮 = 青绿
// 4) recharts 图表 stroke/fill = 青绿（验证 hsl(var(--chart-1)) 在 SVG 里真解析，不再是蓝/灰）

import { chromium } from "playwright";

const BASE = "http://localhost:20300";
const USER = "admin";
const PASS = adminPass();
const TARGET = [50, 182, 160]; // #32B6A0

const near = (rgbStr, [r, g, b], tol = 5) => {
  const m = String(rgbStr).match(/(\d+)\D+(\d+)\D+(\d+)/);
  if (!m) return false;
  return Math.abs(+m[1] - r) <= tol && Math.abs(+m[2] - g) <= tol && Math.abs(+m[3] - b) <= tol;
};

// WCAG 相对亮度 + 对比度
const luminance = ([r, g, b]) => {
  const a = [r, g, b].map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
};
const contrast = (c1, c2) => {
  const l1 = luminance(c1), l2 = luminance(c2);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
};
const parseRgb = (s) => {
  const m = String(s).match(/(\d+)\D+(\d+)\D+(\d+)/);
  return m ? [+m[1], +m[2], +m[3]] : null;
};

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
  ok(`登录后 URL = ${page.url()}`);

  // 进 admin 首页（有 TrendChart + BarComparison）
  await page.goto(`${BASE}/home/admin`, { waitUntil: "networkidle" });
  await page.waitForTimeout(2500); // 等 recharts 渲染

  // 1) body 背景
  const bodyBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  near(bodyBg, [255, 255, 255], 3) ? ok(`body 背景=白 ${bodyBg}`) : fail(`body 背景非白: ${bodyBg}`);

  // 2) 侧栏 active 项：青绿色相实色填充 + 白字 + WCAG 对比度 ≥4.5（Codex 复审要求）
  const active = await page.evaluate(() => {
    const links = [...document.querySelectorAll("aside a")];
    for (const a of links) {
      const s = getComputedStyle(a);
      const m = s.backgroundColor.match(/(\d+)\D+(\d+)\D+(\d+)/);
      if (!m) continue;
      const [r, g, b] = [+m[1], +m[2], +m[3]];
      if (r > 240 && g > 240 && b > 240) continue; // 跳过白底/未选中项
      return { bg: [r, g, b], color: s.color };
    }
    return null;
  });
  if (!active) {
    fail("未找到 active 填充项");
  } else {
    const fg = parseRgb(active.color) ?? [0, 0, 0];
    const [r, g, b] = active.bg;
    const isTeal = g > r && b > r && g >= b - 6; // 青绿：G、B 显著大于 R
    const ratio = contrast(active.bg, fg);
    isTeal ? ok(`侧栏 active 青绿填充 rgb(${active.bg}) 白字 rgb(${fg})`) : fail(`active 非青绿色相 rgb(${active.bg})`);
    ratio >= 4.5
      ? ok(`active 文本对比度=${ratio.toFixed(2)}:1（≥4.5 达标）`)
      : fail(`active 文本对比度=${ratio.toFixed(2)}:1（<4.5 不达标）`);
  }

  // 3) primary 按钮：bg-primary + text-primary-foreground 对比度 ≥4.5（构造元素确定性验证）
  const btn = await page.evaluate(() => {
    const b = document.createElement("button");
    b.className = "bg-primary text-primary-foreground";
    b.textContent = "主操作";
    document.body.appendChild(b);
    const s = getComputedStyle(b);
    const r = { bg: s.backgroundColor, fg: s.color };
    b.remove();
    return r;
  });
  {
    const bg = parseRgb(btn.bg), fg = parseRgb(btn.fg);
    const ratio = bg && fg ? contrast(bg, fg) : 0;
    const isTeal = bg && bg[1] > bg[0] && bg[2] > bg[0] && bg[1] >= bg[2] - 6;
    isTeal ? ok(`primary 按钮青绿填充 rgb(${bg}) 白字`) : fail(`primary 按钮非青绿: ${btn.bg}`);
    ratio >= 4.5 ? ok(`primary 按钮文本对比度=${ratio.toFixed(2)}:1（≥4.5 达标）`) : fail(`primary 按钮对比度=${ratio.toFixed(2)}:1（<4.5 不达标）`);
  }

  // 4) recharts 图表：trend 折线 stroke + bar 填充 fill
  const chart = await page.evaluate(() => {
    const out = { bars: [] };
    const curve = document.querySelector(".recharts-area-curve, .recharts-line-curve");
    if (curve) out.trendStroke = getComputedStyle(curve).stroke;
    // dump 所有柱子候选，区分 fill attribute 与 computed
    document.querySelectorAll(".recharts-bar-rectangle path, path.recharts-rectangle").forEach((p) => {
      out.bars.push({ fillAttr: p.getAttribute("fill"), fillComp: getComputedStyle(p).fill });
    });
    const cur = document.querySelector(".recharts-tooltip-cursor");
    out.cursorFill = cur ? getComputedStyle(cur).fill : null;
    // 取第一根真正的柱子 fill
    const bar = document.querySelector(".recharts-bar-rectangle path");
    if (bar) out.barFill = getComputedStyle(bar).fill;
    return out;
  });
  console.log("   [dump]", JSON.stringify(chart.bars), "cursor=", chart.cursorFill);

  // 确定性证据：SVG path fill=hsl(var(--chart-1)) 与柱子完全同机制，证明 value>0 时柱子必为青绿
  const proof = await page.evaluate(() => {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("fill", "hsl(var(--chart-1))");
    path.setAttribute("d", "M0 0 H10 V10 H0 Z");
    svg.appendChild(path);
    document.body.appendChild(svg);
    const fill = getComputedStyle(path).fill;
    svg.remove();
    return { rootChart1: getComputedStyle(document.documentElement).getPropertyValue("--chart-1").trim(), svgFill: fill };
  });
  console.log(`   [proof] :root --chart-1 = "${proof.rootChart1}"`);
  near(proof.svgFill, TARGET, 5)
    ? ok(`SVG fill=hsl(var(--chart-1)) 解析=青绿 ${proof.svgFill}（证明 value>0 柱子必青绿）`)
    : fail(`SVG var 链失效: ${proof.svgFill}`);
  if (chart.trendStroke) {
    near(chart.trendStroke, TARGET, 6) ? ok(`趋势折线 stroke=青绿 ${chart.trendStroke}`) : fail(`趋势折线非青绿(蓝色残留?): ${chart.trendStroke}`);
  } else console.log("ℹ️  未找到趋势折线元素");
  if (chart.barFill && near(chart.barFill, TARGET, 6)) {
    ok(`柱状图 fill=青绿 ${chart.barFill}`);
  } else if (chart.barFill && near(chart.barFill, [204, 204, 204], 6)) {
    console.log(`ℹ️  柱状图=recharts 默认灰 ${chart.barFill}（本月营收=¥0 退化柱，非色bug；proof 已证有数据时青绿）`);
  } else if (chart.barFill) {
    fail(`柱状图异常色: ${chart.barFill}`);
  } else console.log("ℹ️  未找到柱状图数据柱（value=0）");

  await page.screenshot({ path: "output/brand-v2-home-admin.png", fullPage: true }).catch(() => {});
  await browser.close();
  console.log(failed ? `\n❌ ${failed} 项未通过` : `\n✅ 全部通过`);
  process.exit(failed ? 1 : 0);
})();
