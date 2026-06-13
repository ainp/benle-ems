/**
 * patch_backfill_classhour_courseid - 回填孤儿 ClassHour.courseId（2026-06-12 方案 A）
 *
 * 背景：06m_class_hours 的 courseId 继承自命中的 orderItem（命中率 ~78.5%），旧订单
 *   未命中 idmap 的课时账户落成 courseId=NULL 孤儿行（prod 2798 条 / 2293 学生 / 97217 节余额）。
 *   补课「剩余课时」、考勤 Balance.deduct、按期退费等所有 studentId+courseId 口径的入口
 *   全部看不到这批课时（考勤 allowPartial:true 还会静默扣 0）。
 *
 * 映射规则（优先级从高到低，只填 NULL 绝不覆盖已有值，天然幂等）：
 *  R1 courseTag 经验映射：用非孤儿行统计每个 courseTag 实际指向的 courseId，
 *     单一 courseId 占比 ≥95% 才采纳（prod 实测 54 tag 中 51 个 100% 一致；
 *     course3/course5/course7 不达标自动排除）。数据驱动，不手写字典。
 *  R2 在读班级归属：该学生 ClassStudent(status=1) 班级的 distinct courseId 唯一则采纳。
 *  R3 同学生其余课时行归属：该学生其他非孤儿 ClassHour 的 distinct courseId 唯一则采纳。
 *  兜底：三规则都判不了的输出 CSV 人工清单（_data/orphan_classhour_manual_<target>.csv）。
 *
 * 范围：courseId IS NULL AND deprecated=false 全量（含 periodRemains=0 的历史行，
 *   课时管理按课程列表同样受益）；--dept 对本脚本无意义（全库跨校区），忽略。
 *
 *   npx tsx scripts/migrate-legacy/patch_backfill_classhour_courseid.ts                 # dry-run dev
 *   npx tsx scripts/migrate-legacy/patch_backfill_classhour_courseid.ts --apply         # 写 dev
 *   npx tsx scripts/migrate-legacy/patch_backfill_classhour_courseid.ts --prod --apply  # 写 prod（先开隧道+PROD_DIRECT_URL）
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { parseEtlOptions, banner, getPrisma, ensureProdBackup, runInTx } from "./lib/etl";

const TAG_CONSISTENCY_THRESHOLD = 0.95;

async function main() {
  const opts = parseEtlOptions("patch_backfill_classhour_courseid");
  banner(opts);
  ensureProdBackup(opts);

  const prisma = getPrisma(opts);
  try {
    // ① 孤儿行全量（只取 courseId IS NULL；apply 只填 NULL → 重跑天然幂等）
    const orphans = await prisma.classHour.findMany({
      where: { courseId: null, deprecated: false },
      select: {
        id: true, studentId: true, courseTag: true, seasonTag: true,
        periodRemains: true, period: true, orderId: true, orderItemId: true,
      },
      orderBy: { createdAt: "asc" },
    });
    console.log(`\n孤儿 ClassHour（courseId=NULL, deprecated=false）: ${orphans.length} 条`);
    console.log(`  其中 periodRemains>0: ${orphans.filter((o) => o.periodRemains > 0).length} 条，` +
      `合计余额 ${orphans.reduce((s, o) => s + (o.periodRemains > 0 ? o.periodRemains : 0), 0)} 节`);
    if (orphans.length === 0) { console.log("无孤儿行，退出"); return; }

    // ② R1：非孤儿行 courseTag → courseId 经验分布
    const tagged = await prisma.classHour.groupBy({
      by: ["courseTag", "courseId"],
      where: { courseId: { not: null }, courseTag: { not: null }, deprecated: false },
      _count: { _all: true },
    });
    const tagDist = new Map<string, Map<string, number>>();
    for (const row of tagged) {
      const tag = row.courseTag!;
      if (tag === "") continue;
      if (!tagDist.has(tag)) tagDist.set(tag, new Map());
      const m = tagDist.get(tag)!;
      m.set(row.courseId!, (m.get(row.courseId!) ?? 0) + row._count._all);
    }
    const tagMap = new Map<string, string>(); // tag → courseId（达阈值）
    const tagRejected: string[] = [];
    for (const [tag, dist] of tagDist) {
      const total = [...dist.values()].reduce((s, n) => s + n, 0);
      const [topCourseId, topN] = [...dist.entries()].sort((a, b) => b[1] - a[1])[0];
      if (topN / total >= TAG_CONSISTENCY_THRESHOLD) tagMap.set(tag, topCourseId);
      else tagRejected.push(`${tag}(top ${(100 * topN / total).toFixed(1)}%)`);
    }
    console.log(`\nR1 经验映射：${tagMap.size} 个 tag 达 ≥${TAG_CONSISTENCY_THRESHOLD * 100}% 一致率` +
      (tagRejected.length ? `；排除 ${tagRejected.join("、")}` : ""));

    // ③ R2/R3 预加载：孤儿学生的在读班级课程 + 其余课时行课程
    const stuIds = [...new Set(orphans.map((o) => o.studentId))];
    const [enrollments, siblingHours] = await Promise.all([
      prisma.classStudent.findMany({
        where: { studentId: { in: stuIds }, status: 1, class: { courseId: { not: null } } },
        select: { studentId: true, class: { select: { courseId: true } } },
      }),
      prisma.classHour.findMany({
        where: { studentId: { in: stuIds }, courseId: { not: null }, deprecated: false },
        select: { studentId: true, courseId: true },
      }),
    ]);
    const enrollCourse = new Map<string, Set<string>>();
    for (const e of enrollments) {
      if (!enrollCourse.has(e.studentId)) enrollCourse.set(e.studentId, new Set());
      enrollCourse.get(e.studentId)!.add(e.class.courseId!);
    }
    const siblingCourse = new Map<string, Set<string>>();
    for (const h of siblingHours) {
      if (!siblingCourse.has(h.studentId)) siblingCourse.set(h.studentId, new Set());
      siblingCourse.get(h.studentId)!.add(h.courseId!);
    }

    // ④ 逐行决策
    type Decision = { id: string; courseId: string; rule: "R1" | "R2" | "R3" };
    const decisions: Decision[] = [];
    const manual: typeof orphans = [];
    for (const o of orphans) {
      const tag = o.courseTag ?? "";
      if (tag && tagMap.has(tag)) { decisions.push({ id: o.id, courseId: tagMap.get(tag)!, rule: "R1" }); continue; }
      const enr = enrollCourse.get(o.studentId);
      if (enr?.size === 1) { decisions.push({ id: o.id, courseId: [...enr][0], rule: "R2" }); continue; }
      const sib = siblingCourse.get(o.studentId);
      if (sib?.size === 1) { decisions.push({ id: o.id, courseId: [...sib][0], rule: "R3" }); continue; }
      manual.push(o);
    }
    const ruleCount = (r: string) => decisions.filter((d) => d.rule === r).length;
    console.log(`\n决策：可回填 ${decisions.length} 条（R1=${ruleCount("R1")} R2=${ruleCount("R2")} R3=${ruleCount("R3")}）` +
      `，人工清单 ${manual.length} 条`);

    // 按目标课程汇总（dry-run 核对用）
    const byCourse = new Map<string, number>();
    for (const d of decisions) byCourse.set(d.courseId, (byCourse.get(d.courseId) ?? 0) + 1);
    const courseNames = await prisma.course.findMany({
      where: { id: { in: [...byCourse.keys()] } }, select: { id: true, name: true },
    });
    const cname = new Map(courseNames.map((c) => [c.id, c.name]));
    console.log("\n目标课程分布：");
    for (const [cid, n] of [...byCourse.entries()].sort((a, b) => b[1] - a[1])) {
      console.log(`  ${String(n).padStart(5)} 条 → ${cname.get(cid) ?? cid}`);
    }

    // ⑤ 人工清单 CSV（无论 dry-run/apply 都写，便于跟进）
    if (manual.length > 0) {
      const dir = path.join(__dirname, "_data");
      fs.mkdirSync(dir, { recursive: true });
      const csvPath = path.join(dir, `orphan_classhour_manual_${opts.target}.csv`);
      const header = "classHourId,studentId,courseTag,seasonTag,period,periodRemains,orderId,orderItemId";
      const lines = manual.map((o) =>
        [o.id, o.studentId, o.courseTag ?? "", o.seasonTag ?? "", o.period, o.periodRemains, o.orderId ?? "", o.orderItemId ?? ""].join(","));
      fs.writeFileSync(csvPath, [header, ...lines].join("\n") + "\n");
      console.log(`\n人工清单已写出: ${csvPath}（${manual.length} 条）`);
    }

    if (!opts.apply) {
      console.log("\n🟢 DRY-RUN 结束（未写库）。确认无误后加 --apply 执行。");
      return;
    }

    // ⑥ 单事务回填：按目标课程分组 updateMany；where 带 courseId:null 双保险（绝不覆盖已有值）
    const byCourseIds = new Map<string, string[]>();
    for (const d of decisions) {
      if (!byCourseIds.has(d.courseId)) byCourseIds.set(d.courseId, []);
      byCourseIds.get(d.courseId)!.push(d.id);
    }
    let updated = 0;
    await runInTx(prisma, opts, async (tx) => {
      for (const [courseId, ids] of byCourseIds) {
        const r = await tx.classHour.updateMany({
          where: { id: { in: ids }, courseId: null },
          data: { courseId },
        });
        updated += r.count;
      }
    });
    console.log(`\n🔴 APPLY 完成：实际回填 ${updated} 条（决策 ${decisions.length} 条）`);
    if (updated !== decisions.length) {
      console.warn("⚠️ 实际回填数与决策数不一致（可能并发写入或重跑），请核查");
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
