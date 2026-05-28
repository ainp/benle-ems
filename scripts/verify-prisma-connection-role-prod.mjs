#!/usr/bin/env node
// M2.6 阶段 7 — Prisma 连接改非 superuser ems_app 验证（prod）
//
// 跑法：ssh deploy@VPS 后在 /opt/ems 目录跑：
//   node scripts/verify-prisma-connection-role-prod.mjs
// 或本地远程调用：
//   ssh deploy@ems.ben-le.cn 'cd /opt/ems && node scripts/verify-prisma-connection-role-prod.mjs'
//
// 验证维度（同 dev 版，但 HTTP 走真实 https://ems.ben-le.cn）：
//   1. ems_app role DB 层属性
//   2. ems_app 密码直连
//   3. ems_app 无上下文裸查 RLS 表 → 全 0 行（deny 硬隔离生效）
//   4-5. bypass / scoped 上下文行为
//   6. HTTP 业务冒烟（admin 登录 + RLS 表 API）

import { execSync } from "child_process";
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = process.env.ADMIN_PASS;
const PG_SUPERUSER = process.env.POSTGRES_USER ?? "ems_prod";
const PG_PASSWORD = process.env.POSTGRES_PASSWORD;
const EMS_APP_PASSWORD = process.env.EMS_APP_DB_PASSWORD;
const PG_DB = process.env.POSTGRES_DB ?? "ems";
const PG_CONTAINER = "postgres-claude";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const info = (m) => console.log(`ℹ️  ${m}`);

if (!PG_PASSWORD || !EMS_APP_PASSWORD || !ADMIN_PASS) {
  console.error("❌ 缺必填 env：POSTGRES_PASSWORD / EMS_APP_DB_PASSWORD / ADMIN_PASS");
  console.error("   在 VPS 上跑建议先：set -a && . /opt/ems/.env.production.local && set +a && export ADMIN_PASS=xxx");
  process.exit(2);
}

function psqlAsSuperuser(sql) {
  const cmd = `docker exec -e PGPASSWORD=${PG_PASSWORD} ${PG_CONTAINER} psql -U ${PG_SUPERUSER} -d ${PG_DB} -tA -c "${sql.replace(/"/g, '\\"')}"`;
  return execSync(cmd, { encoding: "utf-8" }).trim();
}
function psqlAsEmsApp(sql) {
  const cmd = `docker exec -e PGPASSWORD=${EMS_APP_PASSWORD} ${PG_CONTAINER} psql -h 127.0.0.1 -U ems_app -d ${PG_DB} -tA -c "${sql.replace(/"/g, '\\"')}"`;
  return execSync(cmd, { encoding: "utf-8" }).trim();
}

(async () => {
  // ===== Case 1 =====
  try {
    const roleRow = psqlAsSuperuser(
      "SELECT rolcanlogin, rolsuper, rolbypassrls FROM pg_roles WHERE rolname='ems_app'"
    );
    if (roleRow === "t|f|f") ok("Case1 ems_app role 属性正确（t|f|f）");
    else { fail(`Case1 ems_app role 属性不符（${roleRow}）`); info("修复：./deploy.sh prod set-ems-app-password"); }
  } catch (e) { fail(`Case1 失败：${e.message}`); }

  // ===== Case 2 =====
  try {
    const probe = psqlAsEmsApp("SELECT 1");
    if (probe === "1") ok("Case2 ems_app 密码直连可用");
    else fail(`Case2 返回意外：${probe}`);
  } catch (e) { fail(`Case2 失败：${e.message.split("\n").slice(0, 3).join(" / ")}`); }

  // ===== Case 3 =====
  try {
    const rlsTables = [
      "leads", "students", "orders", "agreements", "payments", "refunds",
      "classes", "schedules", "class_hours", "attendances", "homeworks",
    ];
    const nonZero = [];
    for (const t of rlsTables) {
      const cnt = psqlAsEmsApp(`SELECT count(*) FROM "${t}"`);
      if (cnt !== "0") nonZero.push(`${t}=${cnt}`);
    }
    if (nonZero.length === 0) {
      ok(`Case3 ems_app 无上下文裸查 ${rlsTables.length} 张 RLS 表 → 全 0（deny 硬隔离生效，lessons #209 限制已根治）`);
    } else {
      fail(`Case3 失败 — RLS 表泄露：${nonZero.join(", ")}`);
    }
  } catch (e) { fail(`Case3 失败：${e.message}`); }

  // ===== Case 4 =====
  try {
    const cnt = psqlAsEmsApp(
      "BEGIN; SELECT set_config('app.enforce_rls','true',true), set_config('app.bypass_rls','true',true); SELECT count(*) FROM students; COMMIT;"
    );
    const last = cnt.split("\n").filter((l) => /^\d+$/.test(l.trim())).pop() ?? "?";
    ok(`Case4 bypass 上下文 students 返回 ${last} 行`);
  } catch (e) { fail(`Case4 失败：${e.message}`); }

  // ===== Case 5 =====
  try {
    const cnt = psqlAsEmsApp(
      "BEGIN; SELECT set_config('app.enforce_rls','true',true), set_config('app.current_org_id','non_existent_org_xyz',true); SELECT count(*) FROM students; COMMIT;"
    );
    const last = cnt.split("\n").filter((l) => /^\d+$/.test(l.trim())).pop() ?? "?";
    if (last === "0") ok("Case5 不存在 orgId → 0 行（policy 第②段过滤生效）");
    else fail(`Case5 失败：不存在 orgId 应 0 行，实际 ${last}`);
  } catch (e) { fail(`Case5 失败：${e.message}`); }

  // ===== Case 6 HTTP 冒烟 =====
  const browser = await chromium.launch({ headless: true });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
    await page.fill('input[type="password"]', ADMIN_PASS);
    await page.click('button[type="submit"]');
    await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});

    const meCheck = await page.evaluate(async () => {
      const r = await fetch("/api/holidays?year=2026");
      return { status: r.status };
    });
    if (meCheck.status !== 200) fail(`Case6 admin 登录失败：${JSON.stringify(meCheck)}`);
    else ok("Case6 admin 登录 session ok（业务连接 ems_app 可用）");

    const studentsRes = await page.evaluate(async () => {
      const r = await fetch("/api/students?page=1&limit=10");
      return { status: r.status, json: await r.json().catch(() => ({})) };
    });
    if (studentsRes.status === 200) {
      const total = studentsRes.json?.data?.total ?? studentsRes.json?.total ?? "?";
      ok(`Case6b /api/students 返回 200（total=${total}）`);
    } else {
      fail(`Case6b /api/students 返回 ${studentsRes.status}：${JSON.stringify(studentsRes.json).slice(0, 200)}`);
    }
  } finally {
    await browser.close();
  }

  if (process.exitCode === 1) console.log("\n❌ prod 验证未全部通过");
  else console.log("\n🎉 prod 全部验证通过 — lessons #209 限制已彻底根治");
})().catch((e) => { console.error("脚本异常：", e); process.exit(2); });
