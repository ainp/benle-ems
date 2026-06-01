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
 *  - orderId/orderItemId ← idmap（命中则关联，约 78.5% 命中）；courseId 继承自命中的 orderItem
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
  await legacy.end();

  // 命中的新 orderItemId → 新 courseId（courseId 继承订单项）
  const prisma = getPrisma(opts);
  const hitNewOiIds = [...new Set(rows.map((r) => orderItemMap[String(r.order_item_id)]).filter(Boolean))] as string[];
  const oiRows = hitNewOiIds.length
    ? await prisma.orderItem.findMany({ where: { id: { in: hitNewOiIds } }, select: { id: true, courseId: true } })
    : [];
  const oiCourseMap = new Map(oiRows.map((o) => [o.id, o.courseId]));

  const stats = { ch: 0, withOi: 0, withCourse: 0, sumPeriod: 0, sumRemains: 0, skipNoStu: 0 };
  const createdIds: string[] = [];

  try {
    await runInTx(prisma, opts, async (tx) => {
      for (const h of rows) {
        const studentId = studentMap[String(h.student_id)];
        if (!studentId) { stats.skipNoStu++; continue; } // 不应发生（已按珠峰学生过滤）
        const newOrderItemId = orderItemMap[String(h.order_item_id)] ?? null;
        const newOrderId = orderMap[String(h.order_id)] ?? null;
        const courseId = newOrderItemId ? (oiCourseMap.get(newOrderItemId) ?? null) : null;
        if (newOrderItemId) stats.withOi++;
        if (courseId) stats.withCourse++;

        const period = toPeriod(h.period);
        const periodRemains = toPeriod(h.period_remains);
        stats.sumPeriod += period;
        stats.sumRemains += periodRemains;

        // 幂等：idmap 优先（重跑不重复插入）
        const existId = idmap.get("classHour", h.id);
        const data: Prisma.ClassHourUncheckedCreateInput = {
          studentId, campusId, organizationId: orgId,
          orderId: newOrderId, orderItemId: newOrderItemId, courseId,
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
    console.log(`  ClassHour ${stats.ch}（关联订单项 ${stats.withOi} / 继承课程 ${stats.withCourse}）`);
    console.log(`  总课时 ${stats.sumPeriod} | 剩余课时合计 ${stats.sumRemains}`);
    if (opts.apply) { idmap.save(); console.log(`\n✅ 已写入 ${opts.target} 并保存 idmap（${idmap.fileName()}）`); }
    else console.log(`\n🟢 dry-run 完成（已回滚未落库）。加 --apply 真正执行。`);
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error("❌ 迁移失败:", e.message); process.exit(1); });
