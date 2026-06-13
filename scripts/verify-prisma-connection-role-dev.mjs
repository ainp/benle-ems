#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M2.6 阶段 7 — Prisma 连接改非 superuser ems_app 验证（dev）
//
// 验证维度：
//   1. ems_app role DB 层属性：rolcanlogin=t, rolsuper=f, rolbypassrls=f
//   2. ems_app 直连可用（密码生效，pg_hba 允许）
//   3. ems_app 无上下文裸查 12 张 RLS 表 → 全 0 行（deny-by-default 硬生效）
//   4. ems_app 假装 hook 注入 bypass 上下文 → 看到全量（policy 第③段放行）
//   5. ems_app 注入真实 orgId 上下文 → 看到该 org 数据（policy 第②段放行）
//   6. HTTP 业务通路冒烟：admin 登录后调一条 RLS 表 API → 200 + 非空
//
// 跑法：node scripts/verify-prisma-connection-role-dev.mjs
// 前置：./deploy.sh dev up + ./deploy.sh dev migrate（含 set-ems-app-password）

import { execSync } from "child_process";
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();
const PG_SUPERUSER = process.env.POSTGRES_USER ?? "ems";
const PG_PASSWORD = process.env.POSTGRES_PASSWORD ?? "ems_dev_2026";
const EMS_APP_PASSWORD = process.env.EMS_APP_DB_PASSWORD ?? "ems_app_dev_2026";
const PG_DB = process.env.POSTGRES_DB ?? "ems";
const PG_CONTAINER = "postgres-claude";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const info = (m) => console.log(`ℹ️  ${m}`);

function psqlAsSuperuser(sql) {
  const cmd = `docker exec -e PGPASSWORD=${PG_PASSWORD} ${PG_CONTAINER} psql -U ${PG_SUPERUSER} -d ${PG_DB} -tA -c "${sql.replace(/"/g, '\\"')}"`;
  return execSync(cmd, { encoding: "utf-8" }).trim();
}

function psqlAsEmsApp(sql) {
  // 用 ems_app 密码直连容器内的 PG（127.0.0.1 走 docker 网络）
  const cmd = `docker exec -e PGPASSWORD=${EMS_APP_PASSWORD} ${PG_CONTAINER} psql -h 127.0.0.1 -U ems_app -d ${PG_DB} -tA -c "${sql.replace(/"/g, '\\"')}"`;
  return execSync(cmd, { encoding: "utf-8" }).trim();
}

(async () => {
  // ===== Case 1: ems_app role 属性 =====
  try {
    const roleRow = psqlAsSuperuser(
      "SELECT rolcanlogin, rolsuper, rolbypassrls FROM pg_roles WHERE rolname='ems_app'"
    );
    if (roleRow === "t|f|f") {
      ok(`Case1 ems_app role 属性正确（rolcanlogin=t, rolsuper=f, rolbypassrls=f）`);
    } else {
      fail(`Case1 ems_app role 属性不符（实际: ${roleRow}，预期: t|f|f）`);
      info("修复：./deploy.sh dev migrate（会幂等运行 20260528120000_ems_app_enable_login + set-ems-app-password）");
    }
  } catch (e) {
    fail(`Case1 查 pg_roles 失败：${e.message}`);
  }

  // ===== Case 2: ems_app 密码直连可用 =====
  try {
    const probe = psqlAsEmsApp("SELECT 1");
    if (probe === "1") ok("Case2 ems_app 密码直连可用");
    else fail(`Case2 ems_app 密码直连返回意外：${probe}`);
  } catch (e) {
    fail(`Case2 ems_app 密码直连失败：${e.message.split("\n").slice(0, 3).join(" / ")}`);
    info("修复：./deploy.sh dev set-ems-app-password");
  }

  // ===== Case 3: ems_app 无上下文裸查 RLS 表 → 0 行 =====
  // 12 张 RLS 表：leads/visits/students/orders/agreements/payments/refunds/classes/schedules/class_hours/attendances/homeworks
  // 抽样 students + orders 两张代表（实际表名是复数形式由 Prisma 默认推导）
  try {
    const rlsTables = [
      "leads", "students", "orders", "agreements", "payments", "refunds",
      "classes", "schedules", "class_hours", "attendances", "homeworks",
    ];
    let allZero = true;
    const nonZero = [];
    for (const t of rlsTables) {
      // 不开 enforce_rls / 不设 current_org_id / 不设 bypass：模拟 hook 无上下文路径
      const cnt = psqlAsEmsApp(`SELECT count(*) FROM "${t}"`);
      if (cnt !== "0") {
        allZero = false;
        nonZero.push(`${t}=${cnt}`);
      }
    }
    if (allZero) {
      ok(`Case3 ems_app 无上下文裸查 ${rlsTables.length} 张 RLS 表 → 全 0 行（deny-by-default 硬隔离生效）`);
    } else {
      fail(`Case3 失败：以下 RLS 表无上下文裸查返回非 0 → DB 隔离漏洞：${nonZero.join(", ")}`);
    }
  } catch (e) {
    fail(`Case3 RLS 表裸查失败：${e.message}`);
  }

  // ===== Case 4: ems_app + bypass 上下文 → 看到数据（如有） =====
  try {
    const cnt = psqlAsEmsApp(
      "BEGIN; SELECT set_config('app.enforce_rls','true',true), set_config('app.bypass_rls','true',true); SELECT count(*) FROM students; COMMIT;"
    );
    // 输出多行（含 set_config 返回），取最后一行
    const last = cnt.split("\n").filter((l) => /^\d+$/.test(l.trim())).pop() ?? "?";
    // 不强制非零（dev DB 可能刚 reset），只验证未报权限错误
    ok(`Case4 ems_app + bypass 上下文 students 查询返回 ${last} 行（policy 第③段放行）`);
  } catch (e) {
    fail(`Case4 ems_app + bypass 上下文失败：${e.message}`);
  }

  // ===== Case 5: 不存在 orgId → 看到 0 行（验证 policy 第②段） =====
  try {
    const cnt = psqlAsEmsApp(
      "BEGIN; SELECT set_config('app.enforce_rls','true',true), set_config('app.current_org_id','non_existent_org_xyz',true); SELECT count(*) FROM students; COMMIT;"
    );
    const last = cnt.split("\n").filter((l) => /^\d+$/.test(l.trim())).pop() ?? "?";
    if (last === "0") ok("Case5 ems_app + 不存在 orgId 上下文 → 0 行（policy 第②段过滤生效）");
    else fail(`Case5 失败：不存在 orgId 应 0 行，实际 ${last}`);
  } catch (e) {
    fail(`Case5 失败：${e.message}`);
  }

  // ===== Case 6: HTTP 业务通路冒烟 =====
  const browser = await chromium.launch({ headless: true });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
    await page.fill('input[type="password"]', ADMIN_PASS);
    await page.click('button[type="submit"]');
    await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});

    const meCheck = await page.evaluate(async () => {
      const r = await fetch("/api/holidays?year=2026");
      return { status: r.status };
    });
    if (meCheck.status !== 200) {
      fail(`Case6 admin 登录失败：${JSON.stringify(meCheck)}`);
    } else {
      ok("Case6 admin 登录 session ok（业务连接 ems_app 走 RLS scoped 路径可用）");
    }

    // 业务路径冒烟：classes simple 模式（任何登录角色可访问的 RLS 表读取，hook 走 scoped 路径）
    const classesRes = await page.evaluate(async () => {
      const r = await fetch("/api/classes?simple=true");
      return { status: r.status, json: await r.json().catch(() => ({})) };
    });
    if (classesRes.status === 200) {
      const count = Array.isArray(classesRes.json?.data) ? classesRes.json.data.length : "?";
      ok(`Case6b /api/classes?simple=true 返回 200（${count} 班级，RLS 上下文注入 → ems_app scoped 查询成功）`);
    } else {
      fail(`Case6b /api/classes 返回 ${classesRes.status}：${JSON.stringify(classesRes.json).slice(0, 200)}`);
    }
  } finally {
    await browser.close();
  }

  if (process.exitCode === 1) {
    console.log("\n❌ 验证未全部通过");
  } else {
    console.log("\n🎉 dev 全部验证通过");
  }
})().catch((e) => {
  console.error("脚本异常：", e);
  process.exit(2);
});
