// 待补课 count 默认时间窗（最近 30 天）统一口径 — prod 只读验证
//
// 覆盖：
//  1. countOnly + recentDays=30 与 ssh psql 独立基准逐值吻合（全局 / 校区过滤）
//  2. 时间窗确实生效（recentDays=30 < 全量）
//  3. 无 recentDays 行为不变（与全量口径一致）
//  4. 前端徽标请求带 recentDays=30（Playwright 拦截 /remedials 页请求）
//
// 用法：node scripts/verify-pending-count-window-prod.mjs
import { chromium } from "playwright";
import { loginAs } from "./lib/playwright-login.mjs";
import { execSync } from "child_process";

const BASE = "https://ems.ben-le.cn";
const RECENT_DAYS = 30;
let pass = 0, fail = 0;
function check(name, ok, detail = "") {
  if (ok) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name} ${detail}`); }
}

function prodSql(sql) {
  // SQL 走 stdin 管道，避免 ssh + docker exec 双层引号转义地狱
  return execSync(
    `ssh deploy@ems.ben-le.cn "docker exec -i postgres-claude psql -U ems_prod -d ems -tA"`,
    { encoding: "utf8", input: sql },
  ).trim();
}

// 与 service 同算法：now - N 天的北京日历日（scheduleDate 是 date 类型）
const sinceDay = new Date(Date.now() - RECENT_DAYS * 24 * 60 * 60 * 1000)
  .toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });

const pendingBaseSql = (extra) => `
  SELECT count(*)::int
  FROM attendances a
  JOIN schedules s ON s.id = a."scheduleId"
  WHERE a.status IN (3, 4)
    ${extra}
    AND COALESCE((
      SELECT sum(CASE WHEN r.deduct > 0 THEN r.deduct ELSE s.deduct END)
      FROM remedials r
      WHERE r."attendanceId" = a.id AND r.status IN (0, 1)
    ), 0) < s.deduct`;

const browser = await chromium.launch({ headless: true });
try {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const hits = [];
  page.on("request", (r) => { if (r.url().includes("/api/remedials/pending")) hits.push(r.url()); });
  await loginAs(page, { base: BASE });

  const getCount = async (qs) => {
    const res = await page.request.get(`${BASE}/api/remedials/pending?${qs}`);
    const j = await res.json();
    return j?.data?.count ?? -1;
  };

  const campusId = prodSql(`
    SELECT s."campusId" FROM attendances a JOIN schedules s ON s.id = a."scheduleId"
    WHERE a.status IN (3,4) AND s."campusId" IS NOT NULL
    GROUP BY s."campusId" ORDER BY count(*) DESC LIMIT 1`);
  console.log(`\n样本校区：${campusId}，时间窗起点：${sinceDay}`);

  console.log("\n[1] 全局口径对照");
  const apiAll = await getCount(`countOnly=1`);
  const apiRecent = await getCount(`countOnly=1&recentDays=${RECENT_DAYS}`);
  const sqlAll = Number(prodSql(pendingBaseSql("")));
  const sqlRecent = Number(prodSql(pendingBaseSql(`AND s."scheduleDate" >= '${sinceDay}'::date`)));
  check(`无时间窗 API=${apiAll} 与 psql=${sqlAll} 吻合（行为不变）`, apiAll === sqlAll);
  check(`recentDays=30 API=${apiRecent} 与 psql=${sqlRecent} 吻合`, apiRecent === sqlRecent);
  check(`时间窗生效（${apiRecent} < ${apiAll}）`, apiRecent < apiAll);

  console.log("\n[2] 校区过滤对照");
  const apiCampusRecent = await getCount(`countOnly=1&campusId=${campusId}&recentDays=${RECENT_DAYS}`);
  const sqlCampusRecent = Number(prodSql(
    pendingBaseSql(`AND s."campusId" = '${campusId}' AND s."scheduleDate" >= '${sinceDay}'::date`),
  ));
  check(`校区+30天 API=${apiCampusRecent} 与 psql=${sqlCampusRecent} 吻合`, apiCampusRecent === sqlCampusRecent);

  console.log("\n[3] 前端徽标请求参数");
  await page.goto(`${BASE}/remedials`);
  await page.waitForTimeout(4000);
  const countHits = hits.filter((u) => u.includes("countOnly=1"));
  check(
    `countOnly 请求全部带 recentDays=30（${countHits.length} 个）`,
    countHits.length > 0 && countHits.every((u) => u.includes("recentDays=30")),
    JSON.stringify(countHits.slice(0, 3)),
  );
} finally {
  await browser.close();
}

console.log(`\n========== 结果：${pass} 通过 / ${fail} 失败 ==========`);
process.exit(fail > 0 ? 1 : 0);
