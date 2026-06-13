import { adminPass } from "./lib/test-creds.mjs";
// 验证 admin 首页跨校区营收（双 bug 修复 + 直营/加盟分组重构）：
//   Bug#1：直营/加盟两图都不被侧栏选中校区收窄 —— 带/不带 campusId 条目数一致
//   Bug#2：柱子营收与 KPI 同口径（上海月）—— 选中校区柱子 === 该校区 KPI；Σ全部柱子 === 全公司 KPI
//   重构：直营按校区颗粒度、加盟按 org 汇总（神木 2 校区合并成 1 行为铁证）
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300"; // 支持 prod 验收：BASE=https://ems.ben-le.cn
const DOUMEN_JINGAN = "cmpxr6yrb0002xrfd66fljsxb"; // 斗门井岸校区（直营 HQ 下，dev=prod 同 id）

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
const toYuan = (v) => (v ? Math.round(Number(String(v).replace(/[^\d.]/g, ""))) : null);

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
    return {
      kpiYuan: toYuan(kpi?.value),
      direct: d.directCampusComparison ?? [],
      franchise: d.franchiseComparison ?? [],
    };
  }

  console.log("【A】不带 campusId（全公司视图）");
  const all = await fetchSummary(`/api/home/summary?role=admin`);
  assert(all.direct.length > 1, `直营返回多校区（${all.direct.length} 个）`);
  assert(all.franchise.length >= 1, `加盟返回加盟商（${all.franchise.length} 个）`);

  // 重构铁证：神木加盟商有 2 个校区，按 org 汇总后应只剩 1 行（按校区会是 2 行）
  const shenmu = all.franchise.filter((f) => f.name.includes("神木"));
  assert(shenmu.length === 1, `加盟按 org 汇总：神木 2 校区合并成 1 行（实际 ${shenmu.length} 行）`);

  // Bug#2 口径一致：Σ(直营 + 加盟) 营收 ≈ 全公司 KPI（容差 ¥1 取整误差）
  const sumAll = [...all.direct, ...all.franchise].reduce((s, c) => s + c.revenueYuan, 0);
  assert(
    all.kpiYuan != null && Math.abs(sumAll - all.kpiYuan) <= 1,
    `口径一致：Σ(直营+加盟) ¥${sumAll.toLocaleString()} ≈ 全公司 KPI ¥${all.kpiYuan?.toLocaleString()}（差 ${Math.abs(sumAll - (all.kpiYuan ?? 0))}）`,
  );

  console.log("【B】带 campusId=斗门井岸（侧栏选中单校区）");
  const scoped = await fetchSummary(`/api/home/summary?role=admin&campusId=${DOUMEN_JINGAN}`);
  assert(
    scoped.direct.length === all.direct.length,
    `Bug#1 直营图不被收窄：带 campusId ${scoped.direct.length} 个 == 不带时 ${all.direct.length} 个`,
  );
  assert(
    scoped.franchise.length === all.franchise.length,
    `Bug#1 加盟图不被收窄：带 campusId ${scoped.franchise.length} 个 == 不带时 ${all.franchise.length} 个`,
  );

  // Bug#2：选中校区柱子营收 === 该校区 KPI 本月营收（同口径）
  const bar = scoped.direct.find((c) => c.name.includes("斗门井岸"));
  assert(!!bar, "斗门井岸出现在直营校区图");
  assert(
    bar && scoped.kpiYuan != null && bar.revenueYuan === scoped.kpiYuan,
    `Bug#2 柱子 === KPI：柱子 ¥${bar?.revenueYuan?.toLocaleString()} == KPI ¥${scoped.kpiYuan?.toLocaleString()}`,
  );

  await browser.close();
  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail === 0 ? 0 : 1);
})();
