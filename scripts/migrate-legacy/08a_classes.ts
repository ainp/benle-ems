/**
 * 08a_classes - 班级迁移（Phase 8 教务层，接在 06m_class_hours 之后）
 *
 * 旧 classes_info（dept 过滤，deleted=0）→ 新 Class。
 * 依赖 idmap：
 *   01_org_campus(org→organizationId / dept→campusId)
 *   06_products(spu→courseId · category→categoryId)  ← 平台级无 dept 后缀
 *   06c_classrooms(classroom→classroomId)
 *   02_users(creator→createdBy，未命中留 null)
 * 写 idmap：class(旧 classes_info.id → 新 Class.id)，供 08b/08c/08d/08f 引用。
 *
 * 状态映射（system_dict_data classes_status）：
 *   1①待开课→0 / 2②开课中-有座→1 / 3③开课中-无座→2 / 4④已结课→3
 * season（lib/season.ts 单一真相源，与 05_orders OrderItemPeriod 逐字同口径）：
 *   YYYY_<season>→{season,year} ; YYYY_Y 全年班→season=null + seasonYear=null（年份留 seasonTag）
 * classes 受 RLS → organizationId 必填 + assertVisibleInTx 门禁（事务最后一步）。
 *
 *   npx tsx scripts/migrate-legacy/08a_classes.ts --dept=114            # dry-run dev
 *   npx tsx scripts/migrate-legacy/08a_classes.ts --dept=114 --apply    # 写 dev
 *   npx tsx scripts/migrate-legacy/08a_classes.ts --dept=114 --prod --apply  # 写 prod
 */
import {
  parseEtlOptions, banner, getPrisma, getLegacyConn, IdMapStore,
  ensureProdBackup, runInTx, assertVisibleInTx, assertNotLiveRerun,
} from "./lib/etl";
import { getCampusConfig } from "./campus-config";
import { parseSeasonTag, seasonToAccountType } from "./lib/season";
import { DUAL_ACCOUNT_LEGACY_ROOT_NAMES } from "./lib/course-fallback";
import type { Prisma } from "@prisma/client";

const toDate = (v: unknown): Date | null => (v ? new Date(v as string) : null);
const toInt = (v: unknown): number => Math.round(Number(v) || 0);

/** classes_info.status → Class.status（官方 dict classes_status，数据佐证 status=4 全部已结课） */
function mapClassStatus(s: unknown): number {
  switch (Number(s)) {
    case 1: return 0; // ①待开课 → 待开课
    case 2: return 1; // ②开课中-有座位 → 开课有座
    case 3: return 2; // ③开课中-无座位 → 开课无座
    case 4: return 3; // ④已结课 → 已结课
    default: return 0; // 未知（不应出现）保守置待开课
  }
}

async function main() {
  const opts = parseEtlOptions("08a_classes", { boolFlags: ["--force-rerun"] });
  banner(opts);
  ensureProdBackup(opts);

  const cfg = getCampusConfig(opts.deptId);
  const TARGET_DEPT = opts.deptId;
  const idmap = new IdMapStore(opts.phase, opts.target, opts.deptId).load();
  const orgMap = idmap.loadFrom("01_org_campus");
  const prodMap = idmap.loadFrom("06_products"); // 平台级，无 dept 后缀
  const roomMap = idmap.loadFrom("06c_classrooms");
  const userMap = idmap.loadFrom("02_users");
  const orgId = orgMap.org?.[cfg.orgCode];
  const campusId = orgMap.dept?.[String(TARGET_DEPT)];
  if (!orgId || !campusId) throw new Error("缺 01_org_campus idmap（先跑 01_org_campus --apply）");
  const spuMap = prodMap.spu ?? {};        // 旧 spu id → 新 courseId（多 spu 可映同 course）
  const catMap = prodMap.category ?? {};   // 旧 category id → 新 categoryId
  const classroomMap = roomMap.classroom ?? {};
  const creatorMap = userMap.user ?? {};
  if (Object.keys(spuMap).length === 0) throw new Error("缺 06_products idmap（先跑 06_products --apply）");

  // 旧库班级（deleted=0, dept 过滤）
  const legacy = await getLegacyConn();
  const [rows] = await legacy.query<any[]>(
    `SELECT * FROM classes_info WHERE deleted=0 AND dept_id=? ORDER BY id ASC`, [TARGET_DEPT]);
  await legacy.end();
  console.log(`\n旧库 dept ${TARGET_DEPT} 班级数: ${rows.length}`);
  if (rows.length === 0) throw new Error("旧库未查到该校区班级");

  const prisma = getPrisma(opts);

  // 双账户归账素材（决策③修订 2026-06-18：仅英文戏剧/中文戏剧两桶纳入；其他课程(62)/周边(63)/无品类留 NULL，不强制双账户化）。
  // 与 06m(ClassHour)、06p(prod 回填) 同一 fail-closed 口径，杜绝「迁移 vs 回填」双真相漂移。
  const targetRootCats = await prisma.courseCategory.findMany({
    where: { name: { in: [...DUAL_ACCOUNT_LEGACY_ROOT_NAMES] }, parentId: null },
    select: { id: true, name: true },
  });
  for (const n of DUAL_ACCOUNT_LEGACY_ROOT_NAMES) {
    if (!targetRootCats.some((c) => c.name === n)) {
      throw new Error(`双账户【历史】顶级品类「${n}」不存在（06_products 未跑或品类名变更）—— fail-closed 拒绝归账`);
    }
  }
  const targetRootIds = new Set(targetRootCats.map((c) => c.id));
  // categoryId → 顶级品类 id（一次性预构）：root = category.parentId ?? category.id。
  // 用 categoryId（而非 courseId）解析，与 06p Class 回填的 COALESCE(pc.id,c.id) FROM classes.categoryId 逐字对齐。
  const allCats = await prisma.courseCategory.findMany({ select: { id: true, parentId: true } });
  const categoryToRoot = new Map<string, string>(allCats.map((c) => [c.id, c.parentId ?? c.id]));

  const stats = {
    created: 0, updated: 0, noCourse: 0, noCat: 0, noRoom: 0, noCreator: 0,
    acctRegular: 0, acctHoliday: 0, acctNull: 0,
    statusDist: {} as Record<number, number>, seasonDist: {} as Record<string, number>,
  };
  const createdIds: string[] = [];
  try {
    // 🛡 已上线防误重跑守卫（链首阶段，整个 08 段在此 fail-fast，避免 08a-08d 先覆盖运营编辑）
    const existingClasses = await prisma.class.count({ where: { campusId, deletedAt: null } });
    assertNotLiveRerun(opts, existingClasses, "个班级",
      "用旧库值覆盖已迁班级字段（回退上线后的改名/改状态/改起止时间/换教师配额等运营编辑）");
    await runInTx(prisma, opts, async (tx) => {
      for (const r of rows) {
        const courseId = spuMap[String(r.course_id)] ?? null;
        const categoryId = catMap[String(r.category_id)] ?? null;
        const classroomId = classroomMap[String(r.classroom_id)] ?? null;
        const createdBy = creatorMap[String(r.creator)] ?? null;
        if (!courseId) stats.noCourse++;
        if (!categoryId) stats.noCat++;
        if (!classroomId) stats.noRoom++;
        if (!createdBy) stats.noCreator++;

        const { season, year } = parseSeasonTag(r.season_tag as string);
        // 与 05_orders OrderItemPeriod 同口径：无季节(全年班_Y)则 season+seasonYear 皆 null（年份留 seasonTag）
        const seasonYear = season ? year : null;

        // 双账户归账：categoryId 的顶级品类命中两桶才打 accountType；周边/无品类 → null（不强制双账户化，决策 ③）
        const rootCategoryId = categoryId ? categoryToRoot.get(categoryId) ?? null : null;
        const inScope = rootCategoryId != null && targetRootIds.has(rootCategoryId);
        const accountType = inScope ? seasonToAccountType(season) : null;
        if (accountType === "regular") stats.acctRegular++;
        else if (accountType === "holiday") stats.acctHoliday++;
        else stats.acctNull++;

        const status = mapClassStatus(r.status);
        stats.statusDist[status] = (stats.statusDist[status] ?? 0) + 1;
        const sKey = season ?? "(全年/无季)";
        stats.seasonDist[sKey] = (stats.seasonDist[sKey] ?? 0) + 1;

        // teacherDeduct：旧 benefit=教师获得课时（1/2），clamp 到 [1,2]，缺省 1
        const teacherDeduct = Math.min(2, Math.max(1, toInt(r.benefit) || 1));
        const no = r.no ? String(r.no) : `LC${r.id}`; // no 空兜底（@unique 必填）

        const data: Prisma.ClassUncheckedCreateInput = {
          no, name: String(r.name),
          campusId, organizationId: orgId,
          courseId, categoryId, classroomId,
          seasonTag: (r.season_tag as string) || null,
          season, seasonYear,
          // 双账户归账（决策 ②③：保留 courseId/season/categoryId，只新增 accountType；仅两桶品类纳入）：
          // 命中两桶 → 春/秋/全年(null)→正规课、暑/寒→假期课；周边/无品类 → null（走老 courseId 逻辑，不强制双账户）。
          accountType,
          level: (r.course_tag as string) || null,
          subCategory: (r.stage_tag as string) || null,
          deduct: toInt(r.deduct) || 2,
          teacherDeduct,
          totalPeriod: toInt(r.avg_targeted_class_hour), // 人均目标课时（学生视角的总课时）
          benefit: null, // 旧无独立收益率；旧 benefit 已映射到 teacherDeduct
          status,
          maxStudent: toInt(r.max_student),
          startTime: toDate(r.start_time),
          endTime: toDate(r.end_time),
          createdBy,
          createdAt: toDate(r.create_time) ?? new Date(),
        };

        // 幂等：idmap → DB 自然键 no 兜底 → create
        let id = idmap.get("class", r.id);
        if (!id) {
          const dup = await tx.class.findFirst({ where: { no, deletedAt: null }, select: { id: true } });
          if (dup) id = dup.id;
        }
        if (id) { await tx.class.update({ where: { id }, data }); stats.updated++; }
        else { const c = await tx.class.create({ data }); id = c.id; stats.created++; }
        idmap.set("class", r.id, id);
        createdIds.push(id);
      }

      // 退化门禁：每行都应处理（班级不跳过）
      if (createdIds.length < rows.length) {
        throw new Error(`退化：迁入 ${createdIds.length} < 旧库 ${rows.length}，事务回滚`);
      }

      // RLS 可见性门禁（classes 受 RLS；必须事务最后一步）
      await assertVisibleInTx(tx, orgId, async (t) => {
        const v = await t.$queryRawUnsafe<{ n: number }[]>(
          `SELECT COUNT(*)::int n FROM classes WHERE id = ANY($1::text[])`, createdIds);
        return [{ label: "本批 classes 在 org 上下文可见", actual: Number(v[0].n), expected: createdIds.length }];
      });
    });

    console.log(`\n统计: 新建 ${stats.created} / 更新 ${stats.updated}`);
    console.log(`  状态分布(新): ${JSON.stringify(stats.statusDist)}  （0待开课/1有座/2无座/3已结课）`);
    console.log(`  季节分布: ${JSON.stringify(stats.seasonDist)}`);
    console.log(`  双账户归账: 正规课 ${stats.acctRegular} / 假期课 ${stats.acctHoliday} / 未归账(其他课程/周边/无品类,NULL) ${stats.acctNull}`);
    console.log(`  未命中 course ${stats.noCourse} / category ${stats.noCat} / classroom ${stats.noRoom} / creator ${stats.noCreator}`);
    if (opts.apply) { idmap.save(); console.log(`\n✅ 已写入 ${opts.target} 并保存 idmap（${idmap.fileName()}）`); }
    else console.log(`\n🟢 dry-run 完成（已回滚未落库）。加 --apply 真正执行。`);
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error("❌ 迁移失败:", e.message); process.exit(1); });
