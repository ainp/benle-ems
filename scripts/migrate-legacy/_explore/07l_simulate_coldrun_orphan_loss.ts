/**
 * 07l_simulate_coldrun_orphan_loss - 模拟「冷启动逐 dept 迁移」对借读生的丢失（dev 专用验证）
 *
 * 复现 migrate-all 顺序 bug：dept 跑 08b 时若后序 dept 的 03 idmap 未生成，借读生（学籍挂他 dept）
 * 被 skip。dev 当前借读数据完整，本脚本删掉指定 dept 的借读 ClassStudent 行（= 冷启动会漏的那批），
 * 使 verify 失败；随后 migrate-all 的 sweep（08b --orphans-only）应把它们补回，verify 复绿。
 *
 *   npx tsx scripts/migrate-legacy/_explore/07l_simulate_coldrun_orphan_loss.ts --dept=125        # dry-run
 *   npx tsx scripts/migrate-legacy/_explore/07l_simulate_coldrun_orphan_loss.ts --dept=125 --apply # 真删（dev）
 */
import { getPrisma, IdMapStore } from "../lib/etl";

async function main() {
  const apply = process.argv.includes("--apply");
  const deptArg = process.argv.find((a) => a.startsWith("--dept="));
  const deptId = deptArg ? parseInt(deptArg.split("=")[1], 10) : NaN;
  if (Number.isNaN(deptId)) { console.error("❌ --dept=N 必填"); process.exit(1); }

  const opts = { apply, target: "dev" as const, phase: "07l_sim", deptId, skipBackup: true };
  const idmap = new IdMapStore("07l_sim", "dev", deptId).load();
  const localStudentNewIds = new Set(Object.values(idmap.loadFrom("03_students").student ?? {}));
  const classNewIds = Object.values(idmap.loadFrom("08a_classes").class ?? {});
  if (classNewIds.length === 0) throw new Error("缺 08a_classes idmap");

  const prisma = getPrisma(opts);
  try {
    // 借读 = 本校区班级里、studentId 不在本校区 03 idmap 的 ClassStudent（学籍挂他 dept，全局兜底连过来）
    const borrowed = await prisma.classStudent.findMany({
      where: { classId: { in: classNewIds }, studentId: { notIn: [...localStudentNewIds] } },
      select: { id: true, studentId: true, classId: true },
    });
    console.log(`dept ${deptId} 本校区班级中的借读 ClassStudent: ${borrowed.length} 条`);
    if (!apply) { console.log("🟢 dry-run（未删）。加 --apply 真删模拟冷启动丢失。"); return; }
    const del = await prisma.classStudent.deleteMany({ where: { id: { in: borrowed.map((b) => b.id) } } });
    console.log(`🗑  已删 ${del.count} 条借读关系（模拟冷启动逐 dept 顺序遗漏）。现在 verify 应失败，跑 sweep 后应复绿。`);
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
