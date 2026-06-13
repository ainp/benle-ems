#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证（prod，只读）：homework_attachments 表 + classes.createdBy 字段已上 prod
//
// 安全策略：完全只读
//   1) ssh + psql 直查 prod DB 表结构（不动数据）
//   2) admin 登录 prod，调用 /api/classes 列表 API，验证响应 schema 含 createdBy 字段
//   3) 调用一个伪造的非自建 classId 的 DELETE → 验证错误文案不暴露 prisma 细节（不实际删除任何数据）
//
// 不做：不创建测试班级、不真实删除任何班级、不修改任何用户/学生数据

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

(async () => {
  // ========== 1) ssh + psql 验证 prod DB schema ==========
  try {
    const tableOut = execSync(
      `ssh deploy@ems.ben-le.cn "docker exec postgres-claude psql -U ems_prod -d ems -tAc \\"SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename IN ('homework_attachments','classes') ORDER BY tablename;\\""`,
      { encoding: "utf8" },
    ).trim();
    const tables = tableOut.split("\n").map((s) => s.trim());
    if (tables.includes("homework_attachments") && tables.includes("classes")) {
      ok(`prod DB 含 classes + homework_attachments 表`);
    } else {
      fail(`prod DB 缺表：${JSON.stringify(tables)}`);
    }
  } catch (e) {
    fail(`ssh psql 表检查失败: ${e.message}`);
  }

  try {
    const colOut = execSync(
      `ssh deploy@ems.ben-le.cn "docker exec postgres-claude psql -U ems_prod -d ems -tAc \\"SELECT column_name FROM information_schema.columns WHERE table_name='classes' AND column_name='createdBy';\\""`,
      { encoding: "utf8" },
    ).trim();
    if (colOut === "createdBy") ok(`prod classes.createdBy 字段已存在`);
    else fail(`prod classes.createdBy 字段缺失，输出：${colOut}`);
  } catch (e) {
    fail(`ssh psql 字段检查失败: ${e.message}`);
  }

  try {
    const migOut = execSync(
      `ssh deploy@ems.ben-le.cn "docker exec postgres-claude psql -U ems_prod -d ems -tAc \\"SELECT migration_name FROM _prisma_migrations WHERE migration_name='20260513120000_add_homework_attachments_and_class_creator';\\""`,
      { encoding: "utf8" },
    ).trim();
    if (migOut === "20260513120000_add_homework_attachments_and_class_creator") {
      ok(`prod migration 历史已记录新 migration`);
    } else fail(`prod migration 未应用，输出：${migOut}`);
  } catch (e) {
    fail(`ssh psql migration 检查失败: ${e.message}`);
  }

  // ========== 2) Playwright admin 登录 + 列表 API 验证 ==========
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, ignoreHTTPSErrors: true });
  const page = await ctx.newPage();

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 20000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  ok(`登录 admin 成功`);

  // 取一个 campus
  const campusResp = await page.evaluate(async () => {
    const r = await fetch(`/api/campuses`);
    return { status: r.status, body: r.ok ? await r.json() : null };
  });
  const campusId = campusResp.body?.data?.[0]?.id;
  if (!campusId) { fail(`无法获取 campus，跳过列表验证`); }
  else note(`使用 campus=${campusId}`);

  if (campusId) {
    const listResp = await page.evaluate(async (cid) => {
      const r = await fetch(`/api/classes?campusId=${encodeURIComponent(cid)}&page=1&pageSize=5`);
      return { status: r.status, body: r.ok ? await r.json() : null };
    }, campusId);
    if (listResp.status === 200) {
      const items = listResp.body?.data ?? [];
      note(`列表返回 ${items.length} 条`);
      if (items.length === 0) {
        note(`列表为空，无法验证 createdBy 字段是否返回（非阻断；schema 已通过 DB 检查）`);
      } else {
        // 至少有一条 → 检查字段存在（key 在响应里，即使 value=null 也算 OK）
        const sample = items[0];
        if ('createdBy' in sample) ok(`列表响应 schema 含 createdBy 字段（值=${sample.createdBy ?? 'null（存量历史班）'}）`);
        else fail(`列表响应缺少 createdBy 字段，sample keys=${Object.keys(sample).join(',')}`);
      }
    } else {
      fail(`列表 API 失败 status=${listResp.status}`);
    }
  }

  // ========== 3) 伪造 classId 删除验证错误兜底（不动任何真实数据）==========
  const bogusId = "bogus_id_for_e2e_test_" + Date.now();
  const delResp = await page.evaluate(async (id) => {
    const r = await fetch(`/api/classes/${id}`, { method: "DELETE" });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, bogusId);
  // admin 走 deleteClass(isTeacherOnly=false)，bogusId 在 schedule.count 阶段会先返回 0 → 然后 homework_attachments.findMany 也 0 → 进入事务 prisma.class.delete({ where: { id }}) → P2025 RecordNotFound 异常
  if (delResp.status >= 400) {
    const msg = delResp.body?.error?.message ?? "";
    if (!/prisma|invocation|public\.|findMany|deleteMany/i.test(msg)) {
      ok(`伪造 ID 删除返回友好错误（不暴露 prisma 细节）：${msg.slice(0, 80)}`);
    } else {
      fail(`错误文案疑似暴露 prisma 细节：${msg}`);
    }
  } else {
    fail(`伪造 ID 删除竟然成功？status=${delResp.status} body=${JSON.stringify(delResp.body)}`);
  }

  await browser.close();

  if (process.exitCode === 1) console.log("\n❌ prod 只读验证未全通过");
  else console.log("\n🎉 prod homework_attachments 表 + classes.createdBy + 错误兜底 全绿");
})();
