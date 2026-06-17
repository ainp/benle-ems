/**
 * 08g_detach_underfunded_class_students - 欠费在读学员退课（Phase 8 收尾守卫）
 *
 * 运行时不变量（入班守卫 enrollStudents + 点名扣课时自动退班）：
 *   学生是班级 C 的有效在读成员 ⟺ 至少有一条关联 active 期 `periodHours - consumedHours ≥ C.deduct`（够下次点名）。
 * 迁移链 08b 无条件建 ClassStudent(status=1)、08f 回填 consumedHours，二者都【未】施加该守卫
 *   → 产生「在读但所有在班期剩余课时 < 扣课时（不够下次点名）」的脏成员。
 * 本阶段按运行时语义清理：把这类成员 status 1→2（退课），与点名扣课时自动退班一致。
 *   ⚠️ 不动 OrderItemPeriod.classId / consumedHours（保留历史与课时归属，与运行时 detach 完全一致）。
 *
 * 范围（用户决策 2026-06-16）：仅**未结课**班级（status≠3）。
 *   已结课班学员课时正常耗尽属历史，无「下次上课」，不退（否则把大量已上完课的历史名册改写成「已退课」）。
 * 无关联期的成员（spu637「导入默认」占位 / rolling 未匹配等）不碰——与运行时一致（无期则该规则不适用）。
 * 多期同班：只要任一在班期剩余 ≥ 扣课时即保留（取 max 剩余），与 enrollStudents 同口径。
 *
 * 依赖 idmap：08a_classes(class)。须在 08b（建成员）+ 08f（回填 consumedHours）之后跑（PHASES 数组顺序保证）。
 * 幂等：仅 status=1 命中违规者才改；重跑已是 status=2 → 命中 0。只触碰「不变量违反者」，安全可重复。
 * 不写 idmap（无下游引用）。class_students 不受 RLS（经 classId 间接隔离），无需 org 上下文。
 *
 *   npx tsx scripts/migrate-legacy/08g_detach_underfunded_class_students.ts --dept=114          # dry-run dev
 *   npx tsx scripts/migrate-legacy/08g_detach_underfunded_class_students.ts --dept=114 --apply  # 写 dev
 *   npx tsx scripts/migrate-legacy/08g_detach_underfunded_class_students.ts --dept=114 --prod --apply  # 写 prod
 */
import {
  parseEtlOptions, banner, getPrisma, IdMapStore, ensureProdBackup, runInTx,
} from "./lib/etl";
import { writeWorklist } from "./lib/review";

type Violation = {
  classStudentId: string;
  classId: string;
  studentId: string;
  className: string;
  deduct: number;
  maxRemain: number;
};

async function main() {
  const opts = parseEtlOptions("08g_detach_underfunded_class_students");
  banner(opts);
  ensureProdBackup(opts);

  const idmap = new IdMapStore(opts.phase, opts.target, opts.deptId).load();
  const classMap = idmap.loadFrom("08a_classes").class ?? {};
  if (Object.keys(classMap).length === 0) throw new Error("缺 08a_classes idmap（先跑 08a --apply）");
  const classNewIds = Object.values(classMap);

  const prisma = getPrisma(opts);
  try {
    // 一次 raw SQL 找出违规者：本校区【未结课】班级(status≠3, deduct>0) 的【在读】成员(status=1)，
    //   其【全部】active 期(classId=本班 / 未退 / 订单已支付) 的 MAX(periodHours-consumedHours) < deduct。
    //   有关联期才纳入（INNER JOIN active_periods）→ 无期成员天然排除（与运行时一致）。
    // ⚠️「已支付订单」口径必须 = [5,10,20]（含已对账 20），与 08f 回填口径【逐字一致】：08f 给 status∈{5,10,20}
    //   的期回填了 classId+consumedHours，若此处只取 [5,10] 则 status=20 的已对账耗尽期被漏判（verify 同口径 → 假绿）。
    const violations = await prisma.$queryRawUnsafe<Violation[]>(
      `WITH active_periods AS (
         SELECT oip."classId" AS class_id, o."studentId" AS student_id,
                MAX(oip."periodHours" - oip."consumedHours") AS max_remain
         FROM order_item_periods oip
         JOIN order_items oi ON oi.id = oip."orderItemId"
         JOIN orders o       ON o.id  = oi."orderId"
         WHERE oip."classId" = ANY($1::text[])
           AND oip."refundedAt" IS NULL
           AND o."deletedAt" IS NULL AND o.status IN (5,10,20)
         GROUP BY oip."classId", o."studentId"
       )
       SELECT cs.id            AS "classStudentId",
              cs."classId"     AS "classId",
              cs."studentId"   AS "studentId",
              c.name           AS "className",
              c.deduct         AS "deduct",
              ap.max_remain    AS "maxRemain"
       FROM class_students cs
       JOIN classes c         ON c.id = cs."classId"
       JOIN active_periods ap ON ap.class_id = cs."classId" AND ap.student_id = cs."studentId"
       WHERE cs.status = 1
         AND c.id = ANY($1::text[])
         AND c."deletedAt" IS NULL
         AND c.status <> 3
         AND c.deduct > 0
         AND ap.max_remain < c.deduct
       ORDER BY cs."classId", cs."studentId"`,
      classNewIds,
    );

    const depleted = violations.filter((v) => Number(v.maxRemain) <= 0).length;
    console.log(`\n本校区未结课班级中「在读但所有在班期剩余 < 扣课时」的成员: ${violations.length}`);
    console.log(`  其中完全耗尽(剩余≤0): ${depleted} / 部分不足(0<剩余<扣课时): ${violations.length - depleted}`);

    if (violations.length > 0) {
      // 零静默：明细留档（无需人工干预，仅供审计追溯）
      const file = writeWorklist({
        phase: "08g_detach_underfunded", topic: "detached_members", target: opts.target, dept: opts.deptId,
        note: "迁移收尾守卫：这些在读成员所有在班期剩余课时 < 班级扣课时（不够下次点名），按运行时规则已退课(status 1→2)。范围仅未结课班级；不动期 classId/consumedHours。",
        header: ["班级", "班级新ID", "学生新ID", "扣课时", "最高在班期剩余"],
        rows: violations.map((v) => [v.className, v.classId, v.studentId, String(v.deduct), String(v.maxRemain)]),
      });
      if (file) console.log(`  明细已留档: ${file}`);
    }

    if (opts.apply && violations.length > 0) {
      const ids = violations.map((v) => v.classStudentId);
      await runInTx(prisma, opts, async (tx) => {
        // 双重确认 status 仍为 1（防并发；幂等）
        const r = await tx.classStudent.updateMany({
          where: { id: { in: ids }, status: 1 },
          data: { status: 2 },
        });
        console.log(`\n✅ 已退课 ${r.count} 名（status 1→2）到 ${opts.target}`);
      });
    } else if (opts.apply) {
      console.log(`\n✅ 无违规成员，无需退课。`);
    } else {
      console.log(`\n🟢 dry-run 完成（未写库，以上为将退课数）。加 --apply 真正执行。`);
    }
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error("❌ 退课清理失败:", e.message); process.exit(1); });
