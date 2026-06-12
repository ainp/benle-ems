// 待补课 count 默认时间窗（最近 30 天）统一口径 — dev 端到端验证
//
// 覆盖：
//  1. countOnly + recentDays=30 与 psql 独立基准逐值吻合（全局 / 校区过滤）
//  2. recentDays=30 计数 < 无时间窗全量计数（时间窗确实生效）
//  3. 无 recentDays 行为不变（与历史全量口径一致，列表「全部」选项依赖此语义）
//  4. list 与 count 同口径（带 recentDays 时 meta.total 一致）
//
// 用法：node scripts/verify-pending-count-window-dev.mjs
import { chromium } from "playwright";
import { loginAs } from "./lib/playwright-login.mjs";
import { execSync } from "child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";
const RECENT_DAYS = 30;
let pass = 0, fail = 0;
function check(name, ok, detail = "") {
  if (ok) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name} ${detail}`); }
}

function devSql(sql) {
  // 多行 SQL 压成单行：JSON.stringify 的 \n 会被 psql 当成元命令解析失败
  const oneLine = sql.replace(/\s+/g, " ").trim();
  return execSync(
    `docker exec -i postgres-claude psql -U ems -d ems -tA -c ${JSON.stringify(oneLine)}`,
    { encoding: "utf8" },
  ).trim();
}

// 与 service 同算法的边界：now - N 天的北京日历日（scheduleDate 是 date 类型，含完整边界日）
const sinceIso = new Date(Date.now() - RECENT_DAYS * 24 * 60 * 60 * 1000)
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
  await loginAs(page, { base: BASE });

  const getCount = async (qs) => {
    const res = await page.request.get(`${BASE}/api/remedials/pending?${qs}`);
    const j = await res.json();
    return j?.data?.count ?? j?.meta?.total ?? -1;
  };

  // 取一个有数据的校区做过滤样本
  const campusId = devSql(`
    SELECT s."campusId" FROM attendances a JOIN schedules s ON s.id = a."scheduleId"
    WHERE a.status IN (3,4) AND s."campusId" IS NOT NULL
    GROUP BY s."campusId" ORDER BY count(*) DESC LIMIT 1`);
  console.log(`\n样本校区：${campusId}，时间窗起点：${sinceIso}`);

  // 1. 全局：API recentDays=30 vs psql 基准
  console.log("\n[1] 全局口径对照");
  const apiAll = await getCount(`countOnly=1`);
  const apiRecent = await getCount(`countOnly=1&recentDays=${RECENT_DAYS}`);
  const sqlAll = Number(devSql(pendingBaseSql("")));
  const sqlRecent = Number(devSql(pendingBaseSql(`AND s."scheduleDate" >= '${sinceIso}'::date`)));
  check(`无时间窗 API=${apiAll} 与 psql=${sqlAll} 吻合（行为不变）`, apiAll === sqlAll);
  check(`recentDays=30 API=${apiRecent} 与 psql=${sqlRecent} 吻合`, apiRecent === sqlRecent);
  check(`时间窗生效（${apiRecent} < ${apiAll}）`, apiRecent < apiAll);

  // 2. 校区过滤：API vs psql
  console.log("\n[2] 校区过滤对照");
  const apiCampusRecent = await getCount(`countOnly=1&campusId=${campusId}&recentDays=${RECENT_DAYS}`);
  const sqlCampusRecent = Number(devSql(
    pendingBaseSql(`AND s."campusId" = '${campusId}' AND s."scheduleDate" >= '${sinceIso}'::date`),
  ));
  check(`校区+30天 API=${apiCampusRecent} 与 psql=${sqlCampusRecent} 吻合`, apiCampusRecent === sqlCampusRecent);

  // 3. list 与 count 同口径
  console.log("\n[3] list 与 count 同口径");
  const listRes = await page.request.get(
    `${BASE}/api/remedials/pending?page=1&pageSize=20&campusId=${campusId}&recentDays=${RECENT_DAYS}`,
  );
  const listJson = await listRes.json();
  check(
    `list meta.total=${listJson?.meta?.total} 与 countOnly=${apiCampusRecent} 一致`,
    listJson?.meta?.total === apiCampusRecent,
  );
} finally {
  await browser.close();
}

console.log(`\n========== 结果：${pass} 通过 / ${fail} 失败 ==========`);
process.exit(fail > 0 ? 1 : 0);
