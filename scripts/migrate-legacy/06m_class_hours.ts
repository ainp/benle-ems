/**
 * 06m_class_hours - 课时账户迁移（解决「学生课时余额全 0」）
 *
 * 真值源：旧 student_class_hour（关联键齐全：student_id/order_id/order_item_id/dept_id/period_remains）。
 *   ⚠️ 废稿 07_class_hours.ts 选了 student_class_hour 但用 findFirst({}) 无映射 + 字段错(courseName)，从未跑通。
 *
 * 依赖 idmap：01_org_campus(org/dept) · 03_students(student) · 05_orders(order/orderItem)
 * 写 idmap：classHour(旧 student_class_hour.id → 新 ClassHour.id)
 *
 * 映射：
 *  - studentId ← idmap.student（珠峰学生，必命中）；campusId=珠峰；organizationId=HQ
 *  - orderId/orderItemId ← idmap（命中则关联）
 *  - courseId 解析链（2026-06-12 修根因，杜绝孤儿行——旧版只走①，未命中 21.5% 全落 NULL）：
 *      ① orderItem 命中 → 继承其 courseId（最精确，绑定真实订单）
 *      ② 旧 course_id 经 06_products spu idmap → 新 courseId
 *      ③ 旧 root_category_id 四桶映射（65英文戏剧/66中文戏剧/62其他/63周边→其他；全表每行必有值）
 *      ④ 仍未解析 → _review/ 人类可读 worklist（姓名/手机/旧学生ID），预期 0 条
 *  - period/periodRemains：旧 decimal 课时 → int（课时本身整数，round）
 *  - tuition/tuitionRemains/unitPrice：旧「元」DECIMAL → 「分」INT（×100）
 *  - periodType ← period_type；仅迁 deleted=0；deprecated=false
 *
 *   npx tsx scripts/migrate-legacy/06m_class_hours.ts                 # dry-run + dev
 *   npx tsx scripts/migrate-legacy/06m_class_hours.ts --apply         # 写 dev
 *   npx tsx scripts/migrate-legacy/06m_class_hours.ts --prod --apply  # 写 prod
 */
import {
  parseEtlOptions, banner, getPrisma, getLegacyConn, IdMapStore,
  ensureProdBackup, runInTx, assertVisibleInTx,
} from "./lib/etl";
import { writeWorklist } from "./lib/review";
import { ROOT_CAT_COURSE_NAME, DUAL_ACCOUNT_LEGACY_ROOT_NAMES } from "./lib/course-fallback";
import { parseSeasonTag, seasonToAccountType } from "./lib/season";
import { getCampusConfig } from "./campus-config";
import type { Prisma } from "@prisma/client";

// TARGET_DEPT/HQ_CODE 改由 main 内 opts.deptId + cfg.orgCode 提供（--dept 参数化）

const toDate = (v: unknown): Date | null => (v ? new Date(v as string) : null);
const toPeriod = (v: unknown): number => Math.round(Number(v) || 0); // 课时：decimal → int
const yuanToFen = (v: unknown): number => Math.round((Number(v) || 0) * 100); // 元 → 分

async function main() {
  const opts = parseEtlOptions("06m_class_hours");
  banner(opts);
  ensureProdBackup(opts);

  const cfg = getCampusConfig(opts.deptId);
  const TARGET_DEPT = opts.deptId;
  const HQ_CODE = cfg.orgCode;
  const idmap = new IdMapStore(opts.phase, opts.target, opts.deptId).load();
  const org = idmap.loadFrom("01_org_campus");
  const stu = idmap.loadFrom("03_students");
  const ord = idmap.loadFrom("05_orders");
  const orgId = org.org?.[HQ_CODE];
  const campusId = org.dept?.[String(TARGET_DEPT)];
  if (!orgId || !campusId) throw new Error("缺 01_org_campus idmap");
  const studentMap = stu.student ?? {};
  const orderMap = ord.order ?? {};
  const orderItemMap = ord.orderItem ?? {};
  const oldStuIds = Object.keys(studentMap);
  if (oldStuIds.length === 0) throw new Error("缺 03_students idmap");

  // 旧库：珠峰学生的课时账户（deleted=0）
  const legacy = await getLegacyConn();
  const [rows] = await legacy.query<any[]>(
    `SELECT * FROM student_class_hour
     WHERE tenant_id=1 AND deleted=0 AND student_id IN (${oldStuIds.join(",")})
     ORDER BY id ASC`);

  // 规则①素材：命中的新 orderItemId → 新 courseId（继承订单项）
  const prisma = getPrisma(opts);
  const hitNewOiIds = [...new Set(rows.map((r) => orderItemMap[String(r.order_item_id)]).filter(Boolean))] as string[];
  const oiRows = hitNewOiIds.length
    ? await prisma.orderItem.findMany({ where: { id: { in: hitNewOiIds } }, select: { id: true, courseId: true } })
    : [];
  const oiCourseMap = new Map(oiRows.map((o) => [o.id, o.courseId]));

  // 规则②素材：旧 spu → 新 courseId（06_products idmap，平台级单份）
  const spuMap: Record<string, string> = idmap.loadFrom("06_products").spu ?? {};
  if (Object.keys(spuMap).length === 0) throw new Error("缺 06_products idmap（先跑 06_products --apply）");

  // 规则③素材：root_category 四桶 → 新课程 id（按名称运行时解析；课程由 06_products 创建）
  const fallbackNames = [...new Set(Object.values(ROOT_CAT_COURSE_NAME))];
  const fallbackCourses = await prisma.course.findMany({
    where: { name: { in: fallbackNames } }, select: { id: true, name: true },
  });
  const nameToCourse = new Map(fallbackCourses.map((c) => [c.name, c.id]));
  for (const n of fallbackNames) {
    if (!nameToCourse.has(n)) throw new Error(`root_category 兜底课程「${n}」不存在（06_products 未跑或课名变更）`);
  }

  // 双账户归账素材（决策④ 2026-06-20：英文戏剧/中文戏剧/其他课程三桶纳入；周边(63)课时并入其他课程；未解析留 NULL 走老 courseId 逻辑）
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
  // courseId → 顶级品类 id（一次性预构，避免每行查库）：root = category.parentId ?? category.id
  const allCourses = await prisma.course.findMany({
    select: { id: true, category: { select: { id: true, parentId: true } } },
  });
  const courseToRoot = new Map<string, string | null>(
    allCourses.map((c) => [c.id, c.category ? c.category.parentId ?? c.category.id : null]),
  );

  // courseId 解析链（①→②→③；④ 残留收集进 worklist）
  type Unresolved = { oldId: string; oldStudentId: string; courseTag: string; seasonTag: string; period: number; remains: number };
  const unresolvedRows: Unresolved[] = [];
  const resolveCourseId = (h: any, newOrderItemId: string | null): { courseId: string | null; src: "oi" | "spu" | "rootCat" | null } => {
    const oiCourse = newOrderItemId ? oiCourseMap.get(newOrderItemId) ?? null : null;
    if (oiCourse) return { courseId: oiCourse, src: "oi" };
    const spuCourse = spuMap[String(h.course_id)] ?? null;
    if (spuCourse) return { courseId: spuCourse, src: "spu" };
    const catName = ROOT_CAT_COURSE_NAME[String(h.root_category_id)];
    const catCourse = catName ? nameToCourse.get(catName) ?? null : null;
    if (catCourse) return { courseId: catCourse, src: "rootCat" };
    return { courseId: null, src: null };
  };

  const stats = { ch: 0, withOi: 0, byOi: 0, bySpu: 0, byRootCat: 0, unresolved: 0, sumPeriod: 0, sumRemains: 0, skipNoStu: 0, acctRegular: 0, acctHoliday: 0, acctNull: 0 };
  const createdIds: string[] = [];

  try {
    await runInTx(prisma, opts, async (tx) => {
      for (const h of rows) {
        const studentId = studentMap[String(h.student_id)];
        if (!studentId) { stats.skipNoStu++; continue; } // 不应发生（已按珠峰学生过滤）
        const newOrderItemId = orderItemMap[String(h.order_item_id)] ?? null;
        const newOrderId = orderMap[String(h.order_id)] ?? null;
        const { courseId, src } = resolveCourseId(h, newOrderItemId);
        if (newOrderItemId) stats.withOi++;
        if (src === "oi") stats.byOi++;
        else if (src === "spu") stats.bySpu++;
        else if (src === "rootCat") stats.byRootCat++;
        else {
          stats.unresolved++;
          unresolvedRows.push({
            oldId: String(h.id), oldStudentId: String(h.student_id),
            courseTag: String(h.course_tag ?? ""), seasonTag: String(h.season_tag ?? ""),
            period: toPeriod(h.period), remains: toPeriod(h.period_remains),
          });
        }

        const period = toPeriod(h.period);
        const periodRemains = toPeriod(h.period_remains);
        stats.sumPeriod += period;
        stats.sumRemains += periodRemains;

        // 双账户归账：rootCategoryId 命中三桶(英文/中文/其他课程)才打 accountType（由 season_tag 推正规/假期）；
        // 周边(63)课时并入其他课程随三桶归账；未解析 → 留 NULL 走老 courseId 逻辑（决策④）。每行单一 season_tag → 天然单账户，无拆分。
        const rootCategoryId = courseId ? courseToRoot.get(courseId) ?? null : null;
        const inScope = rootCategoryId != null && targetRootIds.has(rootCategoryId);
        const accountType = inScope
          ? seasonToAccountType(parseSeasonTag((h.season_tag as string) ?? null).season)
          : null;
        if (accountType === "regular") stats.acctRegular++;
        else if (accountType === "holiday") stats.acctHoliday++;
        else stats.acctNull++;

        // 幂等：idmap 优先（重跑不重复插入）
        const existId = idmap.get("classHour", h.id);
        const data: Prisma.ClassHourUncheckedCreateInput = {
          studentId, campusId, organizationId: orgId,
          orderId: newOrderId, orderItemId: newOrderItemId, courseId,
          rootCategoryId: inScope ? rootCategoryId : null,
          accountType,
          seasonTag: (h.season_tag as string) || null,
          courseTag: (h.course_tag as string) || null,
          periodType: Number(h.period_type) === 2 ? 2 : 1,
          period, periodRemains,
          tuition: yuanToFen(h.tuition),
          tuitionRemains: yuanToFen(h.tuition_remains),
          unitPrice: yuanToFen(h.unit_price),
          deprecated: false,
          remark: (h.remark as string) || null,
          createdAt: toDate(h.create_time) ?? new Date(),
        };
        let ch;
        if (existId) ch = await tx.classHour.update({ where: { id: existId }, data });
        else { ch = await tx.classHour.create({ data }); idmap.set("classHour", h.id, ch.id); }
        createdIds.push(ch.id);
        stats.ch++;
      }

      // ---- 对账门禁：本批 periodRemains 总和与旧库一致 ----
      if (createdIds.length) {
        const agg = await tx.$queryRawUnsafe<{ s: number }[]>(
          `SELECT COALESCE(SUM("periodRemains"),0)::int s FROM class_hours WHERE id = ANY($1::text[])`, createdIds);
        if (Number(agg[0].s) !== stats.sumRemains) {
          throw new Error(`对账失败：DB periodRemains 合计 ${agg[0].s} ≠ 旧库 ${stats.sumRemains}，回滚`);
        }
        console.log(`   ✅ 对账门禁：periodRemains 合计 = ${stats.sumRemains}（与旧库一致）`);
      }

      // ---- RLS 可见性门禁（class_hours 受 RLS；最后一步）----
      if (createdIds.length) {
        await assertVisibleInTx(tx, orgId, async (t) => {
          const r = await t.$queryRawUnsafe<{ n: number }[]>(
            `SELECT COUNT(*)::int n FROM class_hours WHERE id = ANY($1::text[])`, createdIds);
          return [{ label: "本批 class_hours 在 HQ 上下文可见", actual: Number(r[0].n), expected: createdIds.length }];
        });
      }
    });

    console.log(`\n统计:`);
    console.log(`  ClassHour ${stats.ch}（关联订单项 ${stats.withOi}）`);
    console.log(`  courseId 解析链: ①orderItem ${stats.byOi} / ②spu ${stats.bySpu} / ③rootCat ${stats.byRootCat} / ④未解析 ${stats.unresolved}`);
    console.log(`  双账户归账: 常规课 ${stats.acctRegular} / 假期课 ${stats.acctHoliday} / 未归账(其他课程/周边/未解析,NULL) ${stats.acctNull}`);
    console.log(`  总课时 ${stats.sumPeriod} | 剩余课时合计 ${stats.sumRemains}`);

    // ④ 残留 worklist（零静默丢弃铁律；dry-run 也写盘以便提前人工介入）
    if (unresolvedRows.length > 0) {
      const oldStuIdSet = [...new Set(unresolvedRows.map((u) => u.oldStudentId))];
      const [stuRows] = await legacy.query<any[]>(
        `SELECT id, name, mobile FROM student_info WHERE id IN (${oldStuIdSet.join(",")})`);
      const stuInfo = new Map(stuRows.map((s: any) => [String(s.id), s]));
      const file = writeWorklist({
        phase: "06m_class_hours", topic: "unresolved_course", target: opts.target, dept: opts.deptId,
        note: "courseId 三级解析链全部未命中的课时账户。请按姓名/手机在旧系统确认课程归属，在「终审课程名」列填新系统课程名",
        header: ["学生姓名", "手机号", "旧学生ID", "旧课时账户ID", "courseTag", "seasonTag", "总课时", "剩余课时", "终审课程名(必填)"],
        rows: unresolvedRows.map((u) => {
          const s = stuInfo.get(u.oldStudentId);
          return [s?.name ?? "", s?.mobile ?? "", u.oldStudentId, u.oldId, u.courseTag, u.seasonTag, u.period, u.remains, ""];
        }),
      });
      console.log(`\n⚠️ ④未解析 ${unresolvedRows.length} 条已写人工核验工作表: ${file}`);
    }

    if (opts.apply) { idmap.save(); console.log(`\n✅ 已写入 ${opts.target} 并保存 idmap（${idmap.fileName()}）`); }
    else console.log(`\n🟢 dry-run 完成（已回滚未落库）。加 --apply 真正执行。`);
  } finally {
    await legacy.end().catch(() => {});
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error("❌ 迁移失败:", e.message); process.exit(1); });
