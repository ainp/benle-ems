/**
 * 00q_verify_member_reuse_no_overwrite - 验证 07_members 复用/重跑绝不覆盖既有家长账号字段
 *
 * 背景（Codex stop-time）：MemberUser 账号迁移仅 create 播种一次，此后归家长自维护。
 *   旧实现重跑走 update 分支会覆盖家长自填资料。修复后：idmap 命中 / mobile 兜底复用一律只补映射。
 *
 * 本脚本在 dev 上模拟"家长已改过昵称的既有账号"，双向验证不覆盖：
 *   A) mobile 兜底首遇（idmap 无此 member，但库内有同 mobile 账号）→ 复用不回写
 *   B) idmap 命中重跑（A 之后 idmap 已映射）→ 跳过不回写
 * 全程对单个 member 的 nickname 打 SENTINEL，跑完无条件还原（nickname + idmap 文件）。
 *
 * 跑法：npx tsx scripts/migrate-legacy/_explore/00q_verify_member_reuse_no_overwrite.ts
 */
import "dotenv/config";
import { config } from "dotenv";
import { PrismaClient } from "@prisma/client";
import mysql from "mysql2/promise";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, copyFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";

config({ path: ".env.development.local" });

const DEPT = 122; // 小爆炸半径：746 member 全已存在跳过 + backfill 0（122 student dev 漂移），仅验 member 复用路径
const IDMAP = join(process.cwd(), "scripts/migrate-legacy/_idmap/07_members.dev.json");
const STU_IDMAP = join(process.cwd(), "scripts/migrate-legacy/_idmap/03_students.dev.d122.json");
const SENT_A = "ZZ_SENTINEL_PARENT_EDIT_A";
const SENT_B = "ZZ_SENTINEL_PARENT_EDIT_B";

function readJson(p: string): any { return JSON.parse(readFileSync(p, "utf8")); }
function runMembers(): void {
  execFileSync("npx", ["tsx", "scripts/migrate-legacy/07_members.ts", `--dept=${DEPT}`, "--apply"],
    { encoding: "utf8", stdio: "pipe" });
}

async function main() {
  const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
  const legacy = await mysql.createConnection({
    host: process.env.LEGACY_DB_HOST, port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
    user: process.env.LEGACY_DB_USER, password: process.env.LEGACY_DB_PASSWORD,
    database: process.env.LEGACY_DB_NAME, charset: "utf8mb4",
  });

  // 选一个 122 引用、且在 idmap.member 的 member oldId
  const memberMap: Record<string, string> = readJson(IDMAP).member ?? {};
  const stuKeys = Object.keys(readJson(STU_IDMAP).student ?? {});
  const [rows] = await legacy.query<any[]>(
    `SELECT DISTINCT user_id FROM student_info WHERE id IN (${stuKeys.join(",")}) AND user_id IS NOT NULL AND user_id<>0`);
  await legacy.end();
  const oldId = rows.map((r) => String(r.user_id)).find((id) => memberMap[id]);
  if (!oldId) throw new Error("找不到 122 引用且已映射的 member，无法验证");
  const newId = memberMap[oldId];

  // 备份：idmap 文件 + 该 member 原 nickname
  copyFileSync(IDMAP, IDMAP + ".bak");
  const orig = await prisma.memberUser.findUniqueOrThrow({ where: { id: newId }, select: { nickname: true, mobile: true } });
  console.log(`选中 member 旧id=${oldId} → 新id=${newId} | mobile=${orig.mobile} | 原nickname=${orig.nickname}`);

  const results: { name: string; pass: boolean; detail: string }[] = [];
  try {
    // ===== 测试 A：mobile 兜底首遇（idmap 删除该映射，模拟"库内既有同 mobile 账号、idmap 未跟踪"）=====
    await prisma.memberUser.update({ where: { id: newId }, data: { nickname: SENT_A } });
    const m1 = readJson(IDMAP); delete m1.member[oldId]; writeFileSync(IDMAP, JSON.stringify(m1, null, 2));
    runMembers();
    const afterA = await prisma.memberUser.findUniqueOrThrow({ where: { id: newId }, select: { nickname: true } });
    const idmapA: Record<string, string> = readJson(IDMAP).member ?? {};
    const passA = afterA.nickname === SENT_A && idmapA[oldId] === newId;
    results.push({ name: "A mobile兜底首遇不回写", pass: passA,
      detail: `nickname=${afterA.nickname}（期望${SENT_A}）/ idmap复用回填=${idmapA[oldId] === newId}` });

    // ===== 测试 B：idmap 命中重跑（A 后 idmap 已映射）=====
    await prisma.memberUser.update({ where: { id: newId }, data: { nickname: SENT_B } });
    runMembers();
    const afterB = await prisma.memberUser.findUniqueOrThrow({ where: { id: newId }, select: { nickname: true } });
    const passB = afterB.nickname === SENT_B;
    results.push({ name: "B idmap命中重跑不回写", pass: passB,
      detail: `nickname=${afterB.nickname}（期望${SENT_B}）` });
  } finally {
    // 无条件还原：idmap 文件 + nickname
    copyFileSync(IDMAP + ".bak", IDMAP); unlinkSync(IDMAP + ".bak");
    await prisma.memberUser.update({ where: { id: newId }, data: { nickname: orig.nickname } });
    const restored = await prisma.memberUser.findUniqueOrThrow({ where: { id: newId }, select: { nickname: true } });
    console.log(`\n♻️ 已还原：nickname=${restored.nickname} / idmap 从 .bak 恢复`);
    await prisma.$disconnect();
  }

  console.log("\n===== 验证结果 =====");
  for (const r of results) console.log(`  ${r.pass ? "✅" : "❌"} ${r.name}：${r.detail}`);
  const allPass = results.every((r) => r.pass);
  console.log(allPass ? "\n✅ 全部通过：复用/重跑均不覆盖既有家长账号字段" : "\n❌ 存在覆盖，修复未生效");
  process.exit(allPass ? 0 : 1);
}

main().catch((e) => { console.error("验证失败:", e); process.exit(1); });
