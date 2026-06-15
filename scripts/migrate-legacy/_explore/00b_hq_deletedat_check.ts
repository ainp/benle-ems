/**
 * 只读核查：02h_hq_staff 落库的总部员工是否被误映射到【离职】账号
 *   npx tsx scripts/migrate-legacy/_explore/00b_hq_deletedat_check.ts
 */
import { config } from "dotenv";
config({ path: ".env.development.local" });
import { PrismaClient } from "@prisma/client";
import { readFileSync } from "node:fs";

async function main() {
  const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
  if (!url) { console.error("缺 DIRECT_URL"); process.exit(1); }
  const prisma = new PrismaClient({ datasourceUrl: url });
  try {
    const idmap = JSON.parse(readFileSync("scripts/migrate-legacy/_idmap/02h_hq_staff.dev.d100.json", "utf8"));
    const userIds: string[] = Object.values(idmap.user || {});
    const users = await prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, username: true, nickname: true, deletedAt: true,
        userRoles: { select: { role: { select: { code: true } } } },
        userCampuses: { select: { campusId: true } } },
    });
    const left = users.filter((u) => u.deletedAt !== null);
    console.log(`02h idmap 映射 ${userIds.length} 人；其中【映射到离职账号】${left.length} 人：`);
    for (const u of left) {
      console.log(`  ✗ ${u.nickname}(${u.username}) deletedAt=${u.deletedAt?.toISOString()} 角色=[${u.userRoles.map((r) => r.role.code).join(",")}] 校区数=${u.userCampuses.length}`);
    }
    if (left.length === 0) console.log("  ✅ 全部映射到在职账号（本轮 dev 未踩中）");

    // 进一步：这 15 个 username 在库里是否存在「同名离职+在职」并存（风险面）
    console.log(`\n各 username 在库账号分布（在职/离职）：`);
    for (const u of users) {
      const same = await prisma.user.findMany({ where: { username: u.username }, select: { id: true, deletedAt: true } });
      const active = same.filter((s) => s.deletedAt === null).length;
      const dead = same.filter((s) => s.deletedAt !== null).length;
      if (dead > 0) console.log(`  ⚠️ ${u.nickname}(${u.username})：在职 ${active} / 离职 ${dead}${u.deletedAt ? "  ← 本人被映射到离职" : ""}`);
    }
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error("❌", e); process.exit(1); });
