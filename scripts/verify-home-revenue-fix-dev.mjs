import { adminPass } from "./lib/test-creds.mjs";
// 验证 admin 首页跨校区营收修复（两 bug）：
//   Bug #1：跨校区对比图不再被侧栏选中校区收窄 —— 带/不带 campusId 都返回全部校区
//   Bug #2：柱子营收与 KPI 本月营收同口径（上海月窗口）—— 选中校区的柱子 === 该校区 KPI
import { chromium } from "playwright";

const BASE = "http://localhost:20300";
const DOUMEN_JINGAN = "cmpxr6yrb0002xrfd66fljsxb"; // 斗门井岸校区（dev=prod 同 id）

let pass = 0;
let fail = 0;
function assert(cond, msg) {
  if (cond) {
    pass++;
    console.log(`  ✅ ${msg}`);
  } else {
    fail++;
    console.log(`  ❌ ${msg}`);
  }
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext();
  const page = await ctx.newPage();

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', "admin");
  await page.fill('input[type="password"]', adminPass());
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(800);

  async function fetchSummary(url) {
    const j = await page.evaluate(async (u) => {
      const r = await fetch(u, { cache: "no-store" });
      return r.json();
    }, url);
    const d = j?.data?.data ?? {};
    const kpi = (d.kpis ?? []).find((k) => k.label === "本月营收");
    return { kpiValue: kpi?.value ?? null, cc: d.campusComparison ?? [] };
  }

  console.log("【A】不带 campusId（全公司视图）");
  const all = await fetchSummary(`/api/home/summary?role=admin`);
  assert(all.cc.length > 1, `跨校区返回多校区（${all.cc.length} 个）`);

  console.log("【B】带 campusId=斗门井岸（侧栏选中单校区）");
  const scoped = await fetchSummary(`/api/home/summary?role=admin&campusId=${DOUMEN_JINGAN}`);

  // Bug #1：选中单校区时跨校区图仍是全公司，校区数与不带时一致
  assert(
    scoped.cc.length === all.cc.length,
    `Bug#1 跨校区图不被收窄：带 campusId 返回 ${scoped.cc.length} 个 == 不带时 ${all.cc.length} 个`,
  );

  // Bug #2：选中校区的柱子营收 === 该校区 KPI 本月营收（同口径）
  const bar = scoped.cc.find((c) => c.campusName.includes("斗门井岸"));
  assert(!!bar, "找到斗门井岸柱子");
  // KPI value 形如 "¥243,347.00"，取出整数元
  const kpiYuan = scoped.kpiValue ? Math.round(Number(String(scoped.kpiValue).replace(/[^\d.]/g, ""))) : null;
  assert(
    bar && kpiYuan != null && bar.revenueYuan === kpiYuan,
    `Bug#2 柱子营收 === KPI：柱子 ¥${bar?.revenueYuan?.toLocaleString()} == KPI ¥${kpiYuan?.toLocaleString()}`,
  );

  // 一致性：全公司柱子营收总和 ≈ 不带 campusId 的 KPI（容差 ¥1 内，取整误差）
  const sumBars = all.cc.reduce((s, c) => s + c.revenueYuan, 0);
  const allKpiYuan = all.kpiValue ? Math.round(Number(String(all.kpiValue).replace(/[^\d.]/g, ""))) : null;
  assert(
    allKpiYuan != null && Math.abs(sumBars - allKpiYuan) <= 1,
    `口径一致：Σ柱子 ¥${sumBars.toLocaleString()} ≈ 全公司 KPI ¥${allKpiYuan?.toLocaleString()}（差 ${Math.abs(sumBars - (allKpiYuan ?? 0))}）`,
  );

  await browser.close();
  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail === 0 ? 0 : 1);
})();
