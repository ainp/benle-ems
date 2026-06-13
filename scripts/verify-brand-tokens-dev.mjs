import { adminPass } from "./lib/test-creds.mjs";
// 验证 D 统一语义色板令牌：info=受控靛蓝(非品牌青绿) / success=绿 / warning=琥珀，
// 各软底+深字对比度 ≥4.5；外链=品牌青绿(teal)。
// 手段：登录后注入探针元素读 getComputedStyle，绕过具体 UI 状态依赖。
import { chromium } from "playwright";

const BASE = "http://localhost:20300";
const USER = "admin";
const PASS = adminPass();

const toRgb = (s) => (s.match(/(\d+\.?\d*)/g) || []).slice(0, 3).map(Number);
const lum = ([r, g, b]) => {
  const a = [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
};
const contrast = (c1, c2) => { const l1 = lum(c1), l2 = lum(c2); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };
// 饱和蓝(非青绿)：蓝通道明显居首；青绿则绿≈蓝、绿居首
const isSatBlue = ([r, g, b]) => b > g + 40 && b > r + 60;
const isTeal = ([r, g, b]) => g >= b && g > r + 25;
const maxCh = ([r, g, b]) => (r >= g && r >= b ? "r" : g >= b ? "g" : "b");

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  let failed = 0;
  const ok = (m) => console.log(`✅ ${m}`);
  const fail = (m) => { console.log(`❌ ${m}`); failed++; };

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', USER);
  await page.fill('input[type="password"]', PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(1000);

  // 注入探针：每个 token 一个 bg+fg 元素
  const probes = await page.evaluate(() => {
    const specs = [
      { key: "info", cls: "bg-info text-info-foreground" },
      { key: "success", cls: "bg-success text-success-foreground" },
      { key: "warning", cls: "bg-warning text-warning-foreground" },
    ];
    const out = {};
    const host = document.createElement("div");
    host.id = "__brand_probe__";
    document.body.appendChild(host);
    for (const s of specs) {
      const el = document.createElement("div");
      el.className = s.cls;
      el.textContent = "探针";
      host.appendChild(el);
      const cs = getComputedStyle(el);
      out[s.key] = { bg: cs.backgroundColor, fg: cs.color };
    }
    // 外链探针：text-primary
    const link = document.createElement("a");
    link.className = "text-primary";
    link.textContent = "链接";
    host.appendChild(link);
    out.link = { fg: getComputedStyle(link).color };
    return out;
  });

  console.log("探针:", JSON.stringify(probes));

  // 1) info：bg 偏蓝(蓝通道居首) + fg 饱和蓝(非青绿) + 对比度
  {
    const bg = toRgb(probes.info.bg), fg = toRgb(probes.info.fg);
    maxCh(bg) === "b" ? ok(`info 软底偏蓝(b 居首) ${probes.info.bg}`) : fail(`info 软底非蓝 ${probes.info.bg} maxCh=${maxCh(bg)}`);
    isSatBlue(fg) && !isTeal(fg) ? ok(`info 字=饱和靛蓝非青绿 ${probes.info.fg}`) : fail(`info 字疑似青绿/非蓝 ${probes.info.fg}`);
    const c = contrast(bg, fg); c >= 4.5 ? ok(`info 对比度=${c.toFixed(2)}:1`) : fail(`info 对比度=${c.toFixed(2)}:1(<4.5)`);
  }
  // 2) success：bg 偏绿(绿通道居首) + 对比度
  {
    const bg = toRgb(probes.success.bg), fg = toRgb(probes.success.fg);
    maxCh(bg) === "g" ? ok(`success 软底偏绿(g 居首) ${probes.success.bg}`) : fail(`success 软底非绿 ${probes.success.bg}`);
    const c = contrast(bg, fg); c >= 4.5 ? ok(`success 对比度=${c.toFixed(2)}:1`) : fail(`success 对比度=${c.toFixed(2)}:1(<4.5)`);
  }
  // 3) warning：bg 偏琥珀(红通道居首、蓝最低) + 对比度
  {
    const bg = toRgb(probes.warning.bg), fg = toRgb(probes.warning.fg);
    (maxCh(bg) === "r" && bg[2] < bg[1]) ? ok(`warning 软底偏琥珀(r 居首/b 最低) ${probes.warning.bg}`) : fail(`warning 软底非琥珀 ${probes.warning.bg}`);
    const c = contrast(bg, fg); c >= 4.5 ? ok(`warning 对比度=${c.toFixed(2)}:1`) : fail(`warning 对比度=${c.toFixed(2)}:1(<4.5)`);
  }
  // 4) 外链 text-primary = 品牌青绿(teal)
  {
    const fg = toRgb(probes.link.fg);
    isTeal(fg) ? ok(`外链 text-primary=品牌青绿 ${probes.link.fg}`) : fail(`外链 text-primary 非青绿 ${probes.link.fg}`);
  }

  await browser.close();
  console.log(failed ? `\n❌ ${failed} 项未通过` : `\n✅ 全部通过`);
  process.exit(failed ? 1 : 0);
})();
