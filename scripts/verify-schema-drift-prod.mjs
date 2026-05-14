#!/usr/bin/env node
// 验证 prod schema 漂移修复（lessons #139 收尾）
// 逐项 ssh + psql 直查 prod DB，断言每项已对齐 dev 期望状态
//
// 修复项（来自 migration 20260514100000_align_dev_prod_schema_drift）：
//   P1-1~4: homework_students 加 4 字段（gradedAt/gradedBy/status/submittedAt）
//   P1-5:   homework_students_gradedBy_fkey 外键到 users
//   P2-1~2: users 微信索引由 UNIQUE _key 改为普通 _idx（wechatMiniOpenId/wechatUnionId）
//   P3-A:   classes.deduct DEFAULT 1 → 2
//   P3-B:   campus_qr_codes.createdAt/updatedAt timestamptz → timestamp(3)
//   P3-C:   payments.reviewTime timestamptz → timestamp(3)

import { execSync } from "node:child_process";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

function psql(sql) {
  return execSync(
    `ssh deploy@ems.ben-le.cn "docker exec postgres-claude psql -U ems_prod -d ems -tAc \\"${sql.replace(/"/g, '\\\\\\"')}\\""`,
    { encoding: "utf8" },
  ).trim();
}

// ========== P1: homework_students 4 字段 + FK ==========
const fields = psql(
  `SELECT column_name FROM information_schema.columns WHERE table_name='homework_students' AND column_name IN ('gradedAt','gradedBy','status','submittedAt') ORDER BY column_name`,
);
const set = new Set(fields.split("\n").map((s) => s.trim()));
for (const c of ["gradedAt", "gradedBy", "status", "submittedAt"]) {
  if (set.has(c)) ok(`homework_students.${c} 字段存在`);
  else fail(`homework_students.${c} 字段缺失`);
}

const fk = psql(
  `SELECT conname FROM pg_constraint WHERE conname='homework_students_gradedBy_fkey'`,
);
if (fk === "homework_students_gradedBy_fkey") ok(`homework_students_gradedBy_fkey 外键存在`);
else fail(`homework_students_gradedBy_fkey 外键缺失`);

// ========== P2: users 微信索引由 UNIQUE 改为普通 ==========
for (const col of ["wechatMiniOpenId", "wechatUnionId"]) {
  // PG 输出 boolean::text 在 PG14+ 是 'true'/'false'，旧版本是 't'/'f'，统一判断
  const isUnique = psql(
    `SELECT indisunique::text FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid WHERE c.relname='users_${col}_idx'`,
  );
  if (isUnique === "f" || isUnique === "false") ok(`users.${col} 索引为普通索引（非 UNIQUE）`);
  else if (isUnique === "t" || isUnique === "true") fail(`users.${col} 索引仍为 UNIQUE`);
  else fail(`users.${col} 索引名不存在：${isUnique}`);

  const oldKey = psql(
    `SELECT 1 FROM pg_constraint WHERE conname='users_${col}_key' UNION SELECT 1 FROM pg_indexes WHERE indexname='users_${col}_key'`,
  );
  if (!oldKey) ok(`users_${col}_key 旧 UNIQUE 已清理`);
  else fail(`users_${col}_key 旧 UNIQUE 残留`);
}

// ========== P3-A: classes.deduct 默认值 ==========
const deductDefault = psql(
  `SELECT column_default FROM information_schema.columns WHERE table_name='classes' AND column_name='deduct'`,
);
if (deductDefault === "2") ok(`classes.deduct DEFAULT = 2`);
else fail(`classes.deduct DEFAULT 错误：${deductDefault}（期望 2）`);

// ========== P3-B/C: 时区字段 ==========
const tsChecks = [
  { table: "campus_qr_codes", col: "createdAt" },
  { table: "campus_qr_codes", col: "updatedAt" },
  { table: "payments", col: "reviewTime" },
];
for (const { table, col } of tsChecks) {
  const dataType = psql(
    `SELECT data_type FROM information_schema.columns WHERE table_name='${table}' AND column_name='${col}'`,
  );
  if (dataType === "timestamp without time zone") ok(`${table}.${col} 类型 = timestamp without time zone`);
  else fail(`${table}.${col} 类型错误：${dataType}（期望 timestamp without time zone）`);
}

// ========== migration 历史 ==========
const mig = psql(
  `SELECT migration_name FROM _prisma_migrations WHERE migration_name='20260514100000_align_dev_prod_schema_drift'`,
);
if (mig.includes("align_dev_prod_schema_drift")) ok(`migration 已记录到 _prisma_migrations`);
else fail(`migration 历史缺失`);

if (process.exitCode === 1) console.log("\n❌ prod schema 漂移修复未全通过");
else console.log("\n🎉 prod schema 与 dev 完全对齐 (P1+P2+P3 共 11 项断言全绿)");
