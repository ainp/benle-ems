/**
 * 08f_backfill_period_classid - 回填 OrderItemPeriod.classId（Phase 8 增强）
 *
 * 旧库 classes_student 无 order_item_id，故订单期↔班级关联无法直迁。
 * 用业务键反向匹配重建：classes_student(student + course) → 学生该 spu 的 season →
 *   匹配新库 OrderItemPeriod（同 student + 同 courseId + 同 season/seasonYear + 未选班 + 未退费 + **订单已支付 status∈{5,10,20}**），
 *   回填 classId **并同步 consumedHours**（= min(round(旧 deducted_period), periodHours)）。
 *   ⚠️ 只填 classId 不同步消耗会让已结课的期显示"满额剩余/未消耗" → 误判可整额退（资损）/可改班/整期转。
 *
 * ⚠️ 用**学生的 course**（classes_student.course_id，学生买课的 spu）匹配，非班级的 course
 *    （全年班学生可能用旧季课时进新班，见 07h：全年班学生 course 含 2024_summer/2026_Y）。
 * season 口径用 lib/season.ts（与 05_orders OrderItemPeriod 逐字一致，保证匹配得上）。
 *
 * 依赖 idmap：08a_classes(class) · 03_students(student) · 06_products(spu→courseId)
 * 事务化（Codex stop-time）：预加载候选 → 内存匹配 → **单事务内 reset + 逐条回填**（runInTx 原子，任一失败整体回滚，杜绝"重置完只回填一半"脏态）。
 * 幂等：apply 先重置本校区已回填期（classId=null + consumedHours=0）再从干净态重算；used Set 防一对多重复占用。
 * 写 OrderItemPeriod.classId + consumedHours（order_item_periods 不受 RLS）。
 *
 *   npx tsx scripts/migrate-legacy/08f_backfill_period_classid.ts --dept=114            # dry-run dev
 *   npx tsx scripts/migrate-legacy/08f_backfill_period_classid.ts --dept=114 --apply    # 写 dev
 */
import {
  parseEtlOptions, banner, getPrisma, getLegacyConn, IdMapStore, ensureProdBackup, runInTx, assertNotLiveRerun,
} from "./lib/etl";
import { parseSeasonTag } from "./lib/season";

async function main() {
  const opts = parseEtlOptions("08f_backfill_period_classid", { boolFlags: ["--force-rerun", "--orphans-only"] });
  // --orphans-only：仅回填「跨校区借读」生缺失的期 classId（本校区 03 idmap 未命中、全局命中），
  //   纯增量、不 reset 全量、不碰已选班的期、跳过守卫。用于已上线 prod 安全补这批历史遗漏。
  const orphansOnly = process.argv.includes("--orphans-only");
  banner(opts);
  ensureProdBackup(opts);

  const idmap = new IdMapStore(opts.phase, opts.target, opts.deptId).load();
  const classMap = idmap.loadFrom("08a_classes").class ?? {};
  const studentMap = idmap.loadFrom("03_students").student ?? {};
  // 跨校区借读兜底：借读生订单在其所属 dept，须把他们的 newId 纳入候选期查询范围，否则期 classId 无从回填。
  const globalStudentMap = idmap.loadGlobalStudentMap();
  const spuMap = idmap.loadFrom("06_products").spu ?? {};
  if (Object.keys(classMap).length === 0) throw new Error("缺 08a_classes idmap（先跑 08a --apply）");
  if (Object.keys(spuMap).length === 0) throw new Error("缺 06_products idmap");

  // 旧库：班级学生 + 其购课 spu 的 season_tag
  const legacy = await getLegacyConn();
  const [rows] = await legacy.query<any[]>(
    `SELECT cs.id, cs.student_id, cs.classes_id, cs.course_id, cs.deducted_period, sp.season_tag
     FROM classes_student cs
     JOIN classes_info ci ON ci.id=cs.classes_id
     JOIN product_spu sp ON sp.id=cs.course_id
     WHERE cs.deleted=0 AND ci.deleted=0 AND ci.dept_id=? ORDER BY cs.id ASC`, [opts.deptId]);
  await legacy.end();
  console.log(`\n旧库 dept ${opts.deptId} 班级学生（带 spu season）: ${rows.length}`);

  const prisma = getPrisma(opts);
  const classNewIds = Object.values(classMap);                    // 本校区所有班级新 id
  // 候选期范围 = 本校区学生 ∪ 借读生（其订单挂他 dept，须纳入否则查不到其期）
  const studentNewIds = [...new Set([
    ...Object.values(studentMap),
    ...rows.map((r: any) => globalStudentMap[String(r.student_id)]).filter((x): x is string => !!x),
  ])];
  const stats = { filled: 0, crossCampus: 0, ambiguous: 0, noMatch: 0, skipNoClass: 0, skipNoStudent: 0, skipLocal: 0, skipNoCourse: 0, withConsumed: 0, sumConsumed: 0, clamped: 0 };
  const used = new Set<string>(); // 防一对多重复占用（dry-run/apply 一致）
  try {
    // ① 事务外预加载本校区学生的候选订单期（一次 findMany，避免事务内 N 次查询撑爆 prod 隧道 timeout）。
    //    OR[classId:null, classId∈本校区班]：含「未选班」+「上轮已回填将被重置」的期，使 dry-run/apply 看同一全集、命中数不漂移。
    const allPeriods = await prisma.orderItemPeriod.findMany({
      where: {
        OR: [{ classId: null }, { classId: { in: classNewIds } }],
        refundedAt: null,
        // 只回填**已支付订单**的期（status∈{5准已支付待对账,10已支付,20已对账}）。
        // 排除 0待支付（route.ts:47「未支付无课时禁止选班」，且没付钱不该显示已消耗）/30取消/40退费。
        orderItem: { order: { studentId: { in: studentNewIds }, status: { in: [5, 10, 20] } } },
      },
      select: {
        id: true, periodHours: true, season: true, seasonYear: true, seqNo: true,
        orderItem: { select: { courseId: true, order: { select: { studentId: true } } } },
      },
    });
    // 内存索引：studentId|courseId|season|seasonYear → 候选期[]（按 seqNo 升序，歧义取最小）
    const keyOf = (sid: string, cid: string | null, s: string | null, sy: number | null) =>
      `${sid}|${cid ?? ""}|${s ?? ""}|${sy ?? ""}`;
    const index = new Map<string, Array<{ id: string; periodHours: number; seqNo: number }>>();
    for (const p of allPeriods) {
      const k = keyOf(p.orderItem.order.studentId, p.orderItem.courseId, p.season, p.seasonYear);
      let arr = index.get(k);
      if (!arr) { arr = []; index.set(k, arr); }
      arr.push({ id: p.id, periodHours: p.periodHours, seqNo: p.seqNo });
    }
    // 次级按 id 排序：同 seqNo（跨多笔订单各有 seqNo=1）时 tie-break 确定，保证回填可复现
    for (const arr of index.values()) arr.sort((a, b) => a.seqNo - b.seqNo || a.id.localeCompare(b.id));

    // ② 内存匹配，收集回填计划（纯内存，不写库）
    const plan: Array<{ id: string; classId: string; consumedHours: number }> = [];
    for (const r of rows) {
      const classId = classMap[String(r.classes_id)];
      // 学生解析：本校区 idmap 优先；未命中走跨校区借读全局兜底（其期挂他 dept，已纳入 studentNewIds 候选范围）。
      let studentId = studentMap[String(r.student_id)];
      let isCross = false;
      if (!studentId) { studentId = globalStudentMap[String(r.student_id)]; if (studentId) isCross = true; }
      const courseId = spuMap[String(r.course_id)];
      if (!classId) { stats.skipNoClass++; continue; }
      if (!studentId) { stats.skipNoStudent++; continue; }  // 全局也无：学籍 dept 不在迁移范围
      if (orphansOnly && !isCross) { stats.skipLocal++; continue; } // 增量模式只回填借读生的期
      if (isCross) stats.crossCampus++;
      if (!courseId) { stats.skipNoCourse++; continue; }    // 购课 spu 未迁成 Course（归档/旧体验课等）
      const { season, year } = parseSeasonTag(r.season_tag as string);
      const seasonYear = season ? year : null;              // 与 05_orders OrderItemPeriod 同口径
      const candidates = index.get(keyOf(studentId, courseId, season, seasonYear)) ?? [];
      const pick = candidates.find((c) => !used.has(c.id));
      if (!pick) { stats.noMatch++; continue; }
      if (candidates.length > 1) stats.ambiguous++;
      used.add(pick.id);
      // 同步历史消耗：consumedHours = min(round(该班已耗课时), 该期总课时)，clamp 防负剩余（route.ts:62/87、退费转期 UI 依赖此字段）。
      const rawConsumed = Math.round(Number(r.deducted_period) || 0);
      const consumedHours = Math.min(rawConsumed, pick.periodHours);
      if (rawConsumed > pick.periodHours) stats.clamped++;
      if (consumedHours > 0) { stats.withConsumed++; stats.sumConsumed += consumedHours; }
      plan.push({ id: pick.id, classId, consumedHours });
      stats.filled++;
    }

    // ③ 写入：reset + 逐条回填**包在单事务**（runInTx，任一失败整体回滚，杜绝"重置完只回填一半"脏态）。
    //    安全前提：迁移环境（首次迁入）无新系统真实上课，本校区期 consumedHours 全由本脚本写入，reset 不误伤真实消耗。
    if (opts.apply) {
      if (orphansOnly) {
        // 增量补迁：不 reset、不触守卫。仅回填**仍未选班**（classId=null）的借读期——
        //   classId 已非空 = 上线后运营已手动选班，绝不覆盖（updateMany where classId:null 自然跳过）。
        let backfilled = 0, skippedSelected = 0;
        await runInTx(prisma, opts, async (tx) => {
          for (const u of plan) {
            const r = await tx.orderItemPeriod.updateMany({
              where: { id: u.id, classId: null },
              data: { classId: u.classId, consumedHours: u.consumedHours },
            });
            if (r.count > 0) backfilled += r.count; else skippedSelected++;
          }
        });
        console.log(`\n增量回填借读期: 写入 ${backfilled}，已选班跳过(不覆盖运营) ${skippedSelected}（不 reset 任何存量）`);
      } else {
        // 🛡 已上线防误重跑守卫：reset 把本校区班级所有期 classId/consumedHours 清零，会冲掉上线后的选班/改班/消耗（首次迁移为 0 不触发）
        const existingFilled = await prisma.orderItemPeriod.count({ where: { classId: { in: classNewIds } } });
        assertNotLiveRerun(opts, existingFilled, "个已回填订单期", "把这些期 classId/consumedHours 清零再按旧库重算，冲掉上线后的选班/改班/上课消耗");
        await runInTx(prisma, opts, async (tx) => {
          const reset = await tx.orderItemPeriod.updateMany({
            where: { classId: { in: classNewIds } },
            data: { classId: null, consumedHours: 0 },
          });
          console.log(`\n幂等重置本校区已回填期: ${reset.count}（classId=null + consumedHours=0）`);
          for (const u of plan) {
            await tx.orderItemPeriod.update({ where: { id: u.id }, data: { classId: u.classId, consumedHours: u.consumedHours } });
          }
        });
      }
    }

    const matchRate = ((stats.filled / rows.length) * 100).toFixed(1);
    console.log(`\n统计:`);
    console.log(`  回填 classId: ${stats.filled} / ${rows.length}（命中率 ${matchRate}%）`);
    console.log(`  其中跨校区借读期: ${stats.crossCampus}`);
    console.log(`  同步消耗 consumedHours>0: ${stats.withConsumed}（合计 ${stats.sumConsumed} 课时；clamp 到 periodHours 的 ${stats.clamped} 条）`);
    console.log(`  其中一对多歧义(取 seqNo 最小): ${stats.ambiguous}`);
    console.log(`  未匹配订单期（学生无对应未选班期）: ${stats.noMatch}`);
    console.log(`  跳过: 班级未命中 ${stats.skipNoClass} / 学生全局未迁 ${stats.skipNoStudent} / 购课spu未迁成Course ${stats.skipNoCourse}${orphansOnly ? ` / 本校区存量(增量不碰) ${stats.skipLocal}` : ""}`);
    if (opts.apply) console.log(`\n✅ 已回填 ${stats.filled} 条 OrderItemPeriod（classId + consumedHours，单事务原子）到 ${opts.target}`);
    else console.log(`\n🟢 dry-run 完成（未写库，以上为将回填数）。加 --apply 真正执行。`);
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error("❌ 回填失败:", e.message); process.exit(1); });
