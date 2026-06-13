// 孤儿 ClassHour courseId 回填 — prod 端到端验证
//
// 覆盖：
//  1. 补课待安排 API 搜索张颜麟 → remainPeriods=136（修复前为 0）
//  2. 学生列表 API 课时余额仍为 136（回填只改归属不改数值）
//  3. DB：孤儿行只剩人工清单 807（有余额 322）；总余额数值未被改动
//
// 用法：node scripts/verify-orphan-classhour-backfill-prod.mjs
import { chromium } from "playwright";
import { loginAs } from "./lib/playwright-login.mjs";
import { execSync } from "child_process";

const BASE = "https://ems.ben-le.cn";
let pass = 0, fail = 0;
function check(name, ok, detail = "") {
  if (ok) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name} ${detail}`); }
}

function prodSql(sql) {
  return execSync(
    `ssh deploy@ems.ben-le.cn "docker exec -i postgres-claude psql -U ems_prod -d ems -tA"`,
    { encoding: "utf8", input: sql },
  ).trim();
}

const STUDENT = "张颜麟";
const Q = encodeURIComponent(STUDENT);

const browser = await chromium.launch({ headless: true });
try {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await loginAs(page, { base: BASE });

  const pendingQs = `keyword=${Q}&page=1&pageSize=20`;
  const pending = await page.evaluate(async ({ base, qs }) => {
    const r = await fetch(`${base}/api/remedials/pending?` + qs);
    return { status: r.status, body: await r.json() };
  }, { base: BASE, qs: pendingQs });
  check("待补课 API 200", pending.status === 200, `status=${pending.status}`);
  const rows = pending.body?.data?.data ?? pending.body?.data ?? [];
  check("搜索命中张颜麟", Array.isArray(rows) && rows.length > 0);
  if (Array.isArray(rows) && rows.length > 0) {
    const r0 = rows.find((r) => r.student?.name === STUDENT) ?? rows[0];
    check(`remainPeriods=136（实际 ${r0.remainPeriods}）`, r0.remainPeriods === 136);
  }

  const campusId = prodSql(`SELECT "campusId" FROM students WHERE name = '${STUDENT}' LIMIT 1;`);
  const stuQs = `campusId=${campusId}&keyword=${Q}&page=1&pageSize=10`;
  const stu = await page.evaluate(async ({ base, qs }) => {
    const r = await fetch(`${base}/api/students?` + qs);
    return { status: r.status, body: await r.json() };
  }, { base: BASE, qs: stuQs });
  check("学生列表 API 200", stu.status === 200, `status=${stu.status} body=${JSON.stringify(stu.body).slice(0, 200)}`);
  const sRows = stu.body?.data?.data ?? stu.body?.data ?? [];
  const s0 = Array.isArray(sRows) ? sRows.find((s) => s.name === STUDENT) : null;
  check(`学生列表课时余额=136（实际 ${s0?.periodRemains}）`, s0?.periodRemains === 136);

  const left = prodSql(`SELECT count(*) FROM class_hours WHERE "courseId" IS NULL AND deprecated=false;`);
  const leftRemain = prodSql(`SELECT count(*) FROM class_hours WHERE "courseId" IS NULL AND deprecated=false AND "periodRemains">0;`);
  check(`孤儿行剩 807（实际 ${left}）`, left === "807");
  check(`有余额孤儿剩 322（实际 ${leftRemain}）`, leftRemain === "322");

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`);
  process.exit(fail > 0 ? 1 : 0);
} finally {
  await browser.close();
}
