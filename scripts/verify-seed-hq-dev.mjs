#!/usr/bin/env node
/**
 * verify-seed-hq-dev.mjs — 验证 seed.ts HQ upsert + 业务表 organizationId 改造
 *
 * 跑法：node scripts/verify-seed-hq-dev.mjs
 *
 * 断言：
 *  A. seed.ts 源码层面（grep 替代）
 *     - 顶部 prisma.organization.upsert({ where:{ code:"HQ" }}) 命中 1 处
 *     - "organizationId: hqOrg.id" 命中 13 处（对应 13 张 RLS 业务表）
 *
 *  B. 运行时 mini smoke（仅在 dev DB 上操作，不污染数据）
 *     - HQ upsert 幂等：跑两次 organizations 表行数不增
 *     - 创建一行临时 lead 带 organizationId=HQ.id：写得进、查得到、清理掉
 *
 *  C. schema 一致性
 *     - 13 张表的 organizationId 字段全部存在（防止 schema 漂移）
 *
 * 退出码：0 全绿 / 1 任一失败
 */
import { PrismaClient } from "@prisma/client";
import { readFileSync } from "node:fs";

const prisma = new PrismaClient({
  datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL,
});

const results = [];
function ok(name, msg = "") {
  results.push({ name, pass: true, msg });
  console.log(`✅ ${name}${msg ? " — " + msg : ""}`);
}
function fail(name, msg) {
  results.push({ name, pass: false, msg });
  console.error(`❌ ${name} — ${msg}`);
}

const TABLES_WITH_ORG_ID = [
  "campuses",
  "leads",
  "visits",
  "students",
  "orders",
  "agreements",
  "payments",
  "refunds",
  "classes",
  "schedules",
  "attendances",
  "homeworks",
  "class_hours",
];

async function checkSourceGrep() {
  console.log("\n=== A. seed.ts 源码层面验证 ===");
  const src = readFileSync("prisma/seed.ts", "utf8");

  const upsertHits = (src.match(/prisma\.organization\.upsert\(/g) || []).length;
  if (upsertHits >= 1) ok("seed.ts:HQ upsert", `${upsertHits} 处`);
  else fail("seed.ts:HQ upsert", `期望 ≥1 处，实际 ${upsertHits}`);

  const codeHQHits = (src.match(/code:\s*"HQ"/g) || []).length;
  if (codeHQHits >= 1) ok("seed.ts:code='HQ' 字面量", `${codeHQHits} 处`);
  else fail("seed.ts:code='HQ' 字面量", `期望 ≥1 处，实际 ${codeHQHits}`);

  const orgIdHits = (src.match(/organizationId:\s*hqOrg\.id/g) || []).length;
  if (orgIdHits === 13) ok("seed.ts:13 表 organizationId: hqOrg.id", `${orgIdHits}/13 处命中`);
  else fail("seed.ts:13 表 organizationId: hqOrg.id", `期望 13 处，实际 ${orgIdHits}`);

  const prodSrc = readFileSync("prisma/seed-prod.cjs", "utf8");
  if (prodSrc.includes('code: "HQ"')) ok("seed-prod.cjs:HQ 兜底", "");
  else fail("seed-prod.cjs:HQ 兜底", "未找到 code: 'HQ'");

  const prodTsSrc = readFileSync("prisma/seed-prod.ts", "utf8");
  if (prodTsSrc.includes('code: "HQ"')) ok("seed-prod.ts:HQ 兜底", "");
  else fail("seed-prod.ts:HQ 兜底", "未找到 code: 'HQ'");
}

async function checkRuntimeIdempotent() {
  console.log("\n=== B. 运行时 mini smoke ===");
  // B1. HQ upsert 幂等 — 跑两次，organizations 行数不变
  const before = await prisma.organization.count();
  for (let i = 0; i < 2; i++) {
    await prisma.organization.upsert({
      where: { code: "HQ" },
      update: {},
      create: {
        code: "HQ",
        name: "本乐戏剧教育总部",
        shortName: "总部",
        type: "direct",
        status: 1,
        dataOwnership: "hq_only",
      },
    });
  }
  const after = await prisma.organization.count();
  if (after === before) ok("HQ upsert 幂等", `organizations 行数 ${before}→${after} 不变`);
  else fail("HQ upsert 幂等", `organizations ${before}→${after} 增加了 ${after - before} 行`);

  // B2. 取出 HQ，验证关键字段
  const hq = await prisma.organization.findUnique({ where: { code: "HQ" } });
  if (!hq) {
    fail("HQ 存在", "code='HQ' 找不到");
    return;
  }
  const fieldChecks = [
    ["type", "direct", hq.type],
    ["status", 1, hq.status],
    ["dataOwnership", "hq_only", hq.dataOwnership],
    ["name", "本乐戏剧教育总部", hq.name],
  ];
  let allField = true;
  for (const [k, expected, actual] of fieldChecks) {
    if (actual !== expected) {
      fail(`HQ.${k}`, `期望 ${expected}，实际 ${actual}`);
      allField = false;
    }
  }
  if (allField) ok("HQ 字段全对", `id=${hq.id}`);

  // B3. 写一行带 organizationId 的临时 visit（无 unique 约束），证明插得进 + 查得到，最后清理
  // Why: 验证 organizationId 字段在 Prisma model 上确实存在且可写；Lead.studentId 是 unique 不适合做 smoke
  const campus = await prisma.campus.findFirst({ where: { organizationId: hq.id } });
  const student = await prisma.student.findFirst({ where: { organizationId: hq.id } });
  if (!campus || !student) {
    fail("smoke 前置数据", "找不到 HQ 名下的 campus 或 student（dev 数据异常）");
    return;
  }
  const stamp = `seed_hq_verify_${Date.now()}`;
  const visit = await prisma.visit.create({
    data: {
      studentId: student.id,
      campusId: campus.id,
      visitedTime: new Date(),
      validTurn: false,
      organizationId: hq.id,
      remark: stamp,
    },
  });
  const reread = await prisma.visit.findUnique({ where: { id: visit.id }, select: { organizationId: true } });
  if (reread?.organizationId === hq.id) ok("visit 带 organizationId 写入并回读", `id=${visit.id}`);
  else fail("visit 带 organizationId 写入并回读", `期望 ${hq.id}，实际 ${reread?.organizationId}`);
  // 清理
  await prisma.visit.delete({ where: { id: visit.id } });
  ok("smoke 清理完成", `已删除 visit ${visit.id}`);
}

async function checkSchemaConsistency() {
  console.log("\n=== C. schema 一致性（13 表 organizationId 字段存在） ===");
  for (const table of TABLES_WITH_ORG_ID) {
    const rows = await prisma.$queryRawUnsafe(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema='public' AND table_name=$1 AND column_name='organizationId'`,
      table,
    );
    if (Array.isArray(rows) && rows.length === 1) ok(`schema:${table}.organizationId 存在`);
    else fail(`schema:${table}.organizationId 存在`, `查到 ${Array.isArray(rows) ? rows.length : "?"} 行`);
  }
}

async function main() {
  console.log("🔍 verify-seed-hq-dev — 验证 seed HQ + 13 表 organizationId 改造\n");
  try {
    await checkSourceGrep();
    await checkRuntimeIdempotent();
    await checkSchemaConsistency();
  } catch (e) {
    console.error("\n❌ 运行时异常:", e);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
  const passed = results.filter((r) => r.pass).length;
  const total = results.length;
  console.log(`\n=== 汇总: ${passed}/${total} 通过 ===`);
  process.exit(passed === total ? 0 : 1);
}

main();
