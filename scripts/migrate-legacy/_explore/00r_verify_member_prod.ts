/**
 * 00r_verify_member_prod - prod 落库后只读验证 07_members + 07b
 *
 * 验证项（全只读，不写库）：
 *  A. MemberUser 总数 = 6111（114:947 + 122:746 + 113:4418，跨校区去重 30）
 *  B. Student.memberUserId 回填分布（按校区）+ 总数 7142（1080+822+5240）
 *  C. 17 共享员工 UserCampus 必含 井岸113(campusId) 且 campusId 数 ≥2（跨校区可见）
 *  D. 抽样：井岸 STEP3"已存在跳过 30"对应——存在跨 ≥2 校区有娃的家长（用 groupBy 复核）
 *
 * 跑法（需先开隧道 + export PROD_DIRECT_URL）：
 *   npx tsx scripts/migrate-legacy/_explore/00r_verify_member_prod.ts
 */
import "dotenv/config";
import { config } from "dotenv";
import { PrismaClient } from "@prisma/client";

config({ path: ".env.development.local" });

const url = process.env.PROD_DIRECT_URL;
if (!url) throw new Error("缺 PROD_DIRECT_URL（先开隧道：ssh -f -N -L 15432:127.0.0.1:21432 deploy@ems.ben-le.cn，再 export）");
const prisma = new PrismaClient({ datasourceUrl: url });

// STEP4 落库的 17 共享员工 userId（apply 输出明细）
const SHARED_17 = [
  "cmpqsndid0001xr6jr6uubebn", "cmpqsndoi0007xr6jaifxelf5", "cmpqsndul000hxr6jqe0wzoog",
  "cmpqsndxp000nxr6jm4kko6k7", "cmpqsne0t000txr6jkrasrl26", "cmpqsne740015xr6jk8xyvil9",
  "cmpqsneaa001bxr6jo9qwobiy", "cmpqsnedf001hxr6jvlbwfi7o", "cmpqsnejq001txr6jg1aa54aa",
  "cmpqsneq60025xr6j088j40gm", "cmpqsnetc002bxr6jx611vjea", "cmpqsnewf002hxr6j4m2pirpw",
  "cmpqsnezl002nxr6j95xn3e0a", "cmpqsnf2s002txr6j4hntbnn6", "cmpqsnf5z002zxr6jme7jnnjw",
  "cmpqsnfc3003bxr6jexl89ziv", "cmpqsnfii003pxr6jcu0tiqeh",
];
const CAMPUS_113 = "cmpudwyoe0002xr4qzp8fd6k0"; // 斗门井岸

async function main() {
  const results: { name: string; pass: boolean; detail: string }[] = [];

  // ---- A. MemberUser 总数 ----
  const memberTotal = await prisma.memberUser.count();
  results.push({ name: "A MemberUser 总数=6111", pass: memberTotal === 6111,
    detail: `实际 ${memberTotal}（期望 6111 = 947+746+4418）` });

  // ---- B. Student 回填分布 ----
  const linkedTotal = await prisma.student.count({ where: { memberUserId: { not: null } } });
  const dist = await prisma.student.groupBy({
    by: ["campusId"], where: { memberUserId: { not: null } }, _count: { _all: true },
  });
  const campuses = await prisma.campus.findMany({ select: { id: true, name: true } });
  const nameById = new Map(campuses.map((c) => [c.id, c.name]));
  const distStr = dist
    .map((d) => `${nameById.get(d.campusId ?? "") ?? d.campusId}=${d._count._all}`)
    .join(" / ");
  results.push({ name: "B Student 回填总数=7142", pass: linkedTotal === 7142,
    detail: `实际 ${linkedTotal}（期望 7142 = 1080+822+5240）| 分布: ${distStr}` });

  // ---- C. 17 共享员工 UserCampus 跨校区 ----
  const ucs = await prisma.userCampus.findMany({
    where: { userId: { in: SHARED_17 } }, select: { userId: true, campusId: true },
  });
  const byUser = new Map<string, Set<string>>();
  for (const u of ucs) (byUser.get(u.userId) ?? byUser.set(u.userId, new Set()).get(u.userId)!).add(u.campusId);
  let okShared = 0;
  const badShared: string[] = [];
  for (const uid of SHARED_17) {
    const set = byUser.get(uid);
    if (set && set.has(CAMPUS_113) && set.size >= 2) okShared++;
    else badShared.push(`${uid}(${set ? [...set].length + "校区" : "无"})`);
  }
  results.push({ name: "C 17共享员工含113且≥2校区", pass: okShared === 17,
    detail: `达标 ${okShared}/17${badShared.length ? " | 异常: " + badShared.join(",") : ""}` });

  // ---- D. 跨校区共享家长复核（student 跨 ≥2 校区的 member 数）----
  const grouped = await prisma.student.groupBy({
    by: ["memberUserId"], where: { memberUserId: { not: null } },
  });
  // 对每个 member 数其 distinct campusId（再查一次聚合）
  const crossCampus = await prisma.student.groupBy({
    by: ["memberUserId", "campusId"], where: { memberUserId: { not: null } },
  });
  const campusCntByMember = new Map<string, number>();
  for (const g of crossCampus) {
    const k = g.memberUserId!;
    campusCntByMember.set(k, (campusCntByMember.get(k) ?? 0) + 1);
  }
  const crossN = [...campusCntByMember.values()].filter((n) => n >= 2).length;
  results.push({ name: "D 跨≥2校区家长数=30", pass: crossN === 30,
    detail: `实际 ${crossN}（期望 30 = STEP3 已存在跳过数）| distinct家长 ${grouped.length}` });

  console.log("\n===== prod 落库验证 =====");
  for (const r of results) console.log(`  ${r.pass ? "✅" : "❌"} ${r.name}：${r.detail}`);
  const allPass = results.every((r) => r.pass);
  console.log(allPass ? "\n✅ 全部通过：07_members + 07b prod 落库正确" : "\n❌ 存在偏差，需排查");
  await prisma.$disconnect();
  process.exit(allPass ? 0 : 1);
}

main().catch((e) => { console.error("验证失败:", e); process.exit(1); });
