/**
 * patch_backfill_classhour_courseid v2 - 迁移课时行 courseId 旧库真值对账（2026-06-12）
 *
 * v1（经验映射：courseTag 统计/在读班/同学生课时行）已被本版取代：v2 直接用旧库真值键
 *   `student_class_hour.course_id`（经 06_products spu idmap）+ `root_category_id`（四桶兜底），
 *   与修复后的 06m 解析链完全一致——执行后现库 ≡ 修复后 06m 全链重迁结果，无需重置重迁。
 *
 * 对账范围：06m idmap 内全部迁移课时行（新系统自建的 ClassHour 不在 idmap，不触碰）。
 * 每行期望值 expected：
 *   ① 行上 orderItemId 非空且该订单项 courseId 非空 → 继承（迁移时已正确，优先级最高）
 *   ② 旧 course_id ∈ spuMap → 映射
 *   ③ 旧 root_category_id 四桶 → 兜底
 * 与现值比对：
 *   - 现值 NULL → 回填 expected（v1 漏掉的 807 条在此清零）
 *   - 现值 ≠ expected → 校正（v1 经验映射与旧库真值不一致的行），明细出人类可读报告
 *   - expected 解析不出 → _review/ worklist（预期 0）
 *
 *   npx tsx scripts/migrate-legacy/patch_backfill_classhour_courseid.ts                 # dry-run dev
 *   npx tsx scripts/migrate-legacy/patch_backfill_classhour_courseid.ts --apply         # 写 dev
 *   npx tsx scripts/migrate-legacy/patch_backfill_classhour_courseid.ts --prod --apply  # 写 prod（先开隧道+PROD_DIRECT_URL）
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { parseEtlOptions, banner, getPrisma, getLegacyConn, ensureProdBackup, runInTx } from "./lib/etl";
import { ROOT_CAT_COURSE_NAME } from "./lib/course-fallback";
import { writeWorklist, enrichStudents, REVIEW_DIR } from "./lib/review";

const IDMAP_DIR = path.join(__dirname, "_idmap");

function loadMergedClassHourIdMap(target: "dev" | "prod"): Map<string, string> {
  const re = new RegExp(`^06m_class_hours\\.${target}(\\.d\\d+)?\\.json$`);
  const oldToNew = new Map<string, string>();
  for (const f of fs.readdirSync(IDMAP_DIR)) {
    if (!re.test(f)) continue;
    const m = JSON.parse(fs.readFileSync(path.join(IDMAP_DIR, f), "utf8")).classHour ?? {};
    for (const [oldId, newId] of Object.entries(m)) oldToNew.set(oldId, newId as string);
  }
  return oldToNew;
}

const chunk = <T,>(arr: T[], n: number): T[][] =>
  Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, (i + 1) * n));

async function main() {
  const opts = parseEtlOptions("patch_backfill_classhour_courseid");
  banner(opts);
  ensureProdBackup(opts);

  const oldToNew = loadMergedClassHourIdMap(opts.target);
  if (oldToNew.size === 0) throw new Error("缺 06m_class_hours idmap");
  console.log(`\n06m idmap（全 dept 合并）: ${oldToNew.size} 条`);

  // 旧库真值：course_id / root_category_id
  const legacy = await getLegacyConn();
  type LegacyRow = { id: string; course_id: string; root_category_id: string };
  const legacyById = new Map<string, LegacyRow>();
  for (const ids of chunk([...oldToNew.keys()], 5000)) {
    const [rows] = await legacy.query<any[]>(
      `SELECT id, course_id, root_category_id FROM student_class_hour WHERE id IN (${ids.join(",")})`);
    for (const r of rows) legacyById.set(String(r.id), {
      id: String(r.id), course_id: String(r.course_id ?? ""), root_category_id: String(r.root_category_id ?? ""),
    });
  }
  await legacy.end();
  console.log(`旧库行: ${legacyById.size} 条`);

  const prisma = getPrisma(opts);
  try {
    // 规则②素材：spu idmap（平台级单份）
    const spuMap: Record<string, string> =
      JSON.parse(fs.readFileSync(path.join(IDMAP_DIR, `06_products.${opts.target}.json`), "utf8")).spu ?? {};

    // 规则③素材：四桶课程按名称解析
    const fallbackNames = [...new Set(Object.values(ROOT_CAT_COURSE_NAME))];
    const courses = await prisma.course.findMany({ where: { name: { in: fallbackNames } }, select: { id: true, name: true } });
    const nameToCourse = new Map(courses.map((c) => [c.name, c.id]));
    for (const n of fallbackNames) {
      if (!nameToCourse.has(n)) throw new Error(`四桶兜底课程「${n}」不存在`);
    }
    const courseName = new Map(courses.map((c) => [c.id, c.name]));

    // 现库行 + 规则①素材（orderItem courseId）
    type NewRow = { id: string; courseId: string | null; orderItemId: string | null; studentId: string };
    const newRows: NewRow[] = [];
    for (const ids of chunk([...oldToNew.values()], 5000)) {
      newRows.push(...await prisma.classHour.findMany({
        where: { id: { in: ids } },
        select: { id: true, courseId: true, orderItemId: true, studentId: true },
      }));
    }
    const oiIds = [...new Set(newRows.map((r) => r.orderItemId).filter((x): x is string => !!x))];
    const oiCourse = new Map<string, string | null>();
    for (const ids of chunk(oiIds, 5000)) {
      for (const oi of await prisma.orderItem.findMany({ where: { id: { in: ids } }, select: { id: true, courseId: true } })) {
        oiCourse.set(oi.id, oi.courseId);
      }
    }
    // 补充 courseName 字典（报告用，覆盖①②来源的课程）
    const extraCourseIds = [...new Set([
      ...newRows.map((r) => r.courseId), ...oiCourse.values(), ...Object.values(spuMap),
    ])].filter((x): x is string => !!x && !courseName.has(x));
    for (const ids of chunk(extraCourseIds, 5000)) {
      for (const c of await prisma.course.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })) {
        courseName.set(c.id, c.name);
      }
    }

    const newToOld = new Map([...oldToNew.entries()].map(([o, n]) => [n, o]));

    // 逐行对账
    type Change = { id: string; studentId: string; from: string | null; to: string; kind: "fill" | "correct"; src: string };
    const changes: Change[] = [];
    const unresolved: NewRow[] = [];
    let ok = 0;
    for (const row of newRows) {
      const lg = legacyById.get(newToOld.get(row.id) ?? "");
      const inherited = row.orderItemId ? oiCourse.get(row.orderItemId) ?? null : null;
      const expected =
        inherited
        ?? (lg ? spuMap[lg.course_id] ?? null : null)
        ?? (lg ? nameToCourse.get(ROOT_CAT_COURSE_NAME[lg.root_category_id] ?? "") ?? null : null);
      const src = inherited ? "①orderItem" : lg && spuMap[lg.course_id] ? "②spu" : "③rootCat";
      if (!expected) { unresolved.push(row); continue; }
      if (row.courseId === expected) { ok++; continue; }
      changes.push({ id: row.id, studentId: row.studentId, from: row.courseId, to: expected, kind: row.courseId ? "correct" : "fill", src });
    }
    const fills = changes.filter((c) => c.kind === "fill");
    const corrects = changes.filter((c) => c.kind === "correct");
    console.log(`\n对账：一致 ${ok} / 回填 NULL ${fills.length} / 校正 ${corrects.length} / 未解析 ${unresolved.length}`);
    const bySrc = (arr: Change[]) => ["①orderItem", "②spu", "③rootCat"].map((s) => `${s}=${arr.filter((c) => c.src === s).length}`).join(" ");
    console.log(`  回填来源: ${bySrc(fills)} | 校正来源: ${bySrc(corrects)}`);

    // 人类可读报告：校正明细（v1 经验映射 vs 旧库真值）；dry-run 也写盘供核对
    if (corrects.length > 0) {
      const stu = await enrichStudents(prisma, opts.target, corrects.map((c) => c.studentId));
      fs.mkdirSync(REVIEW_DIR, { recursive: true });
      const rpt = path.join(REVIEW_DIR, `patch_classhour_corrections.${opts.target}.csv`);
      const lines = [
        "# v1 经验回填与旧库真值不一致的校正明细（v2 自动执行，本表仅供核查，无需人工回灌）",
        "学生姓名,手机号,校区,原课程(v1),校正为(旧库真值),来源,classHourId",
        ...corrects.map((c) => {
          const s = stu.get(c.studentId);
          return [s?.name ?? "", s?.mobile ?? "", s?.campusName ?? "",
            courseName.get(c.from ?? "") ?? c.from ?? "(空)", courseName.get(c.to) ?? c.to, c.src, c.id]
            .map((v) => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v)).join(",");
        }),
      ];
      fs.writeFileSync(rpt, lines.join("\n") + "\n");
      console.log(`  校正明细报告: ${rpt}`);
    }

    // 未解析 worklist（预期 0；人类可用键铁律）
    if (unresolved.length > 0) {
      const stu = await enrichStudents(prisma, opts.target, unresolved.map((r) => r.studentId));
      const file = writeWorklist({
        phase: "patch_classhour", topic: "unresolved_course", target: opts.target,
        note: "courseId 三级解析链全部未命中。请按姓名/手机在旧系统确认课程归属，在「终审课程名」列填新系统课程名",
        header: ["学生姓名", "手机号", "校区", "旧学生ID", "终审课程名(必填)", "classHourId"],
        rows: unresolved.map((r) => {
          const s = stu.get(r.studentId);
          return [s?.name ?? "", s?.mobile ?? "", s?.campusName ?? "", s?.legacyStudentId ?? "", "", r.id];
        }),
      });
      console.log(`  ⚠️ 未解析 worklist: ${file}`);
    }

    if (!opts.apply) {
      console.log("\n🟢 DRY-RUN 结束（未写库）。确认无误后加 --apply 执行。");
      return;
    }

    // 单事务执行：按目标课程分组 updateMany（id 精确集合，courseId 单字段，不可能动余额）
    const byTarget = new Map<string, string[]>();
    for (const c of changes) {
      if (!byTarget.has(c.to)) byTarget.set(c.to, []);
      byTarget.get(c.to)!.push(c.id);
    }
    let updated = 0;
    await runInTx(prisma, opts, async (tx) => {
      for (const [courseId, ids] of byTarget) {
        for (const part of chunk(ids, 5000)) {
          const r = await tx.classHour.updateMany({ where: { id: { in: part } }, data: { courseId } });
          updated += r.count;
        }
      }
    });
    console.log(`\n🔴 APPLY 完成：实际更新 ${updated} 条（回填 ${fills.length} + 校正 ${corrects.length}）`);
    if (updated !== changes.length) console.warn("⚠️ 实际更新数与对账数不一致，请核查");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
