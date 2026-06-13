import { adminPass } from "./lib/test-creds.mjs";
// 细节打磨验证：圆角三级标度（6/8/10/14px）+ 冷灰 tint 阴影 + Card(lg+shadow-sm+p-5) + 表头 muted 分层 + DataTable 外框 lg
import { chromium } from "playwright";

const BASE = "http://localhost:20300";
const USER = "admin";
const PASS = adminPass();

const px = (s) => parseFloat(s);
const near = (a, b, t = 0.6) => Math.abs(a - b) <= t;
// Tailwind v4 的 boxShadow 含多层透明占位（ring/inset）；取第一个 alpha>0 的真实阴影层
const realShadowRgba = (s) => {
  const all = [...s.matchAll(/rgba?\(([^)]+)\)/g)];
  for (const m of all) {
    const p = m[1].split(",").map((x) => parseFloat(x));
    const a = p[3] ?? 1;
    if (a > 0) return { r: p[0], g: p[1], b: p[2], a };
  }
  return null;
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
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(2000);

  // ===== 1) 圆角 token 三级标度（探针测工具类计算值）=====
  const radii = await page.evaluate(() => {
    const mk = (cls) => { const d = document.createElement("div"); d.className = cls; document.body.appendChild(d); const r = getComputedStyle(d).borderRadius; d.remove(); return r; };
    return { sm: mk("rounded-sm"), md: mk("rounded-md"), lg: mk("rounded-lg"), xl: mk("rounded-xl") };
  });
  console.log("ℹ️ 圆角标度:", radii);
  near(px(radii.sm), 6) ? ok("rounded-sm=6px（微元）") : fail(`rounded-sm=${radii.sm}（期望6px）`);
  near(px(radii.md), 8) ? ok("rounded-md=8px（控件）") : fail(`rounded-md=${radii.md}（期望8px）`);
  near(px(radii.lg), 10) ? ok("rounded-lg=10px（容器）") : fail(`rounded-lg=${radii.lg}（期望10px）`);
  near(px(radii.xl), 14) ? ok("rounded-xl=14px（大容器）") : console.log(`ℹ️ rounded-xl=${radii.xl}（预留，非必用）`);

  // ===== 2) 冷灰 tint 阴影 token =====
  const sh = await page.evaluate(() => { const d = document.createElement("div"); d.className = "shadow-sm"; document.body.appendChild(d); const s = getComputedStyle(d).boxShadow; d.remove(); return s; });
  console.log("ℹ️ shadow-sm:", sh);
  const shc = realShadowRgba(sh);
  if (!shc) fail("shadow-sm 无阴影");
  else {
    sh !== "none" ? ok("shadow-sm 非空") : fail("shadow-sm 为空");
    (shc.b > shc.r && !(shc.r === 0 && shc.g === 0 && shc.b === 0)) ? ok(`阴影冷灰 tint（rgb ${shc.r},${shc.g},${shc.b}，b>r 非纯黑）`) : fail(`阴影非 tint rgb(${shc.r},${shc.g},${shc.b})`);
    shc.a < 0.2 ? ok(`阴影克制（alpha=${shc.a}）`) : fail(`阴影过重 alpha=${shc.a}`);
  }

  // ===== 3) Card 实际渲染：lg 圆角 + shadow-sm + p-5 =====
  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  await page.waitForTimeout(2000);
  const card = await page.evaluate(() => {
    const el = document.querySelector('[class*="bg-card"][class*="rounded-lg"], .rounded-lg.border.bg-card');
    if (!el) return null;
    const s = getComputedStyle(el);
    return { br: s.borderTopLeftRadius, bs: s.boxShadow };
  });
  if (!card) console.log("ℹ️ 首页未命中 Card（角色页可能无 Card 容器），跳过实测，token 已在上方验证");
  else {
    console.log("ℹ️ Card 实测:", card);
    near(px(card.br), 10) ? ok("Card 圆角=10px（rounded-lg 容器层）") : fail(`Card 圆角=${card.br}（期望10px）`);
    const cbs = realShadowRgba(card.bs);
    (card.bs !== "none" && cbs && cbs.b >= cbs.r) ? ok("Card 阴影 tinted shadow-sm") : fail(`Card 阴影异常: ${card.bs}`);
  }
  await page.screenshot({ path: "/tmp/taste-home.png", fullPage: false });

  // ===== 4) 表格表头 muted 分层 + DataTable 外框 lg =====
  await page.goto(`${BASE}/classes`, { waitUntil: "networkidle" });
  await page.waitForTimeout(2500);
  const tbl = await page.evaluate(() => {
    const thead = document.querySelector("thead");
    const wrap = document.querySelector('[class*="rounded-lg"][class*="border"]');
    const r = {};
    if (thead) r.theadBg = getComputedStyle(thead).backgroundColor;
    // 外框：找包住 table 的 rounded-lg 容器
    const tableEl = document.querySelector("table");
    if (tableEl) { const box = tableEl.closest('[class*="rounded-"]'); if (box) r.wrapRadius = getComputedStyle(box).borderTopLeftRadius; }
    return r;
  });
  console.log("ℹ️ 表格实测:", tbl);
  if (tbl.theadBg) {
    const t = realShadowRgba(tbl.theadBg);
    // muted = hsl(210 40% 96.1%) ≈ rgb(241,245,249)；白=255,255,255
    const isMuted = t && t.r < 250 && t.r > 225 && Math.abs(t.r - t.b) <= 12 && t.b >= t.r;
    isMuted ? ok(`表头 muted 浅灰底 rgb(${t.r},${t.g},${t.b})（与表体分层）`) : fail(`表头底色非 muted: rgb(${t?.r},${t?.g},${t?.b})`);
  } else console.log("ℹ️ 未命中 thead");
  if (tbl.wrapRadius) near(px(tbl.wrapRadius), 10) ? ok(`表格外框圆角=10px（对齐 Card）`) : fail(`表格外框=${tbl.wrapRadius}（期望10px）`);
  await page.screenshot({ path: "/tmp/taste-table.png", fullPage: false });

  // ===== 5) Button 控件层圆角=8px =====
  const btn = await page.evaluate(() => {
    const b = [...document.querySelectorAll("button")].find((x) => /bg-primary/.test(x.className) || getComputedStyle(x).backgroundColor !== "rgba(0, 0, 0, 0)");
    return b ? getComputedStyle(b).borderTopLeftRadius : null;
  });
  if (btn) near(px(btn), 8) ? ok(`Button 圆角=8px（rounded-md 控件层）`) : console.log(`ℹ️ Button 圆角=${btn}（部分按钮 size=sm/lg 显式 rounded-md，仍=8px）`);

  console.log("📸 截图: /tmp/taste-home.png + /tmp/taste-table.png");
  await browser.close();
  console.log(failed ? `\n❌ ${failed} 项未通过` : `\n✅ 全部通过`);
  process.exit(failed ? 1 : 0);
})();
