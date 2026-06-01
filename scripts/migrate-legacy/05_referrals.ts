/**
 * 05_referrals - Phase 3c：转介绍记录
 *
 * 旧 student_student_referral：student_id=被介绍学生 / user_id=转介绍人(会员,非学生) / referral_username=介绍人名 / referral_type。
 * 新 Referral.leadId 必填 → 经 被介绍学生 → 其 Lead 映射（仅斗门珠峰已迁学生的 lead 可挂）。
 * referrerStudentId 保守置 null（旧 user_id 是会员用户非学生，无法可靠映射），保留 referrerName。
 * Referral 不受 RLS → 归属断言（leadId 关联斗门珠峰 lead）。
 *
 *   npx tsx scripts/migrate-legacy/05_referrals.ts                 # dry-run + dev
 *   npx tsx scripts/migrate-legacy/05_referrals.ts --prod --apply  # 写 prod
 */
import {
  parseEtlOptions, banner, getPrisma, getLegacyConn, IdMapStore,
  ensureProdBackup, runInTx,
} from "./lib/etl";
import { getCampusConfig } from "./campus-config";

// DEPT 改由 main 内 opts.deptId 提供（--dept 参数化）

async function main() {
  const opts = parseEtlOptions("05_referrals");
  banner(opts);
  ensureProdBackup(opts);

  const DEPT = opts.deptId;
  const cfg = getCampusConfig(opts.deptId);
  const idmap = new IdMapStore(opts.phase, opts.target, opts.deptId).load();
  const campusSk = idmap.loadFrom("01_org_campus");
  const studentSk = idmap.loadFrom("03_students");
  const campusId = campusSk.dept?.[String(DEPT)];
  if (!campusId) throw new Error("缺 Phase1 idmap");
  const studentMap = studentSk.student || {};
  if (Object.keys(studentMap).length === 0) throw new Error("缺 Phase3a 学生 idmap");
  const stuOldIds = Object.keys(studentMap);

  const legacy = await getLegacyConn();
  const [refs] = await legacy.query<any[]>(
    `SELECT * FROM student_student_referral WHERE deleted=0 AND student_id IN (${stuOldIds.join(",")}) ORDER BY id`);
  await legacy.end();
  console.log(`待迁转介绍 = ${refs.length}（被介绍学生 ∈ ${cfg.campusName}已迁）`);

  const prisma = getPrisma(opts);
  const stats = { created: 0, updated: 0, skipNoLead: 0 };
  try {
    // 预加载 campus=114 的 Lead：newStudentId → leadId
    const leads = await prisma.lead.findMany({ where: { campusId }, select: { studentId: true, id: true } });
    const leadByStudent = new Map(leads.map((l) => [l.studentId, l.id]));
    console.log(`${cfg.campusName} Lead 数 = ${leadByStudent.size}`);

    await runInTx(prisma, opts, async (tx) => {
      for (const r of refs) {
        const newSid = studentMap[String(r.student_id)];
        const leadId = newSid ? leadByStudent.get(newSid) : undefined;
        if (!leadId) { stats.skipNoLead++; continue; }
        const data = {
          leadId,
          referrerStudentId: null as string | null, // 旧 user_id 是会员非学生，保守不映射
          referrerName: (r.referral_username as string) || null,
          referrerMobile: null as string | null,
          referralType: r.referral_type != null ? Number(r.referral_type) : null,
        };
        const oldId = String(r.id);
        const ex = idmap.get("referral", oldId);
        if (ex) { await tx.referral.update({ where: { id: ex }, data }); stats.updated++; }
        else { const x = await tx.referral.create({ data }); idmap.set("referral", oldId, x.id); stats.created++; }
      }

      // 安全门禁：Referral 不受 RLS → 归属断言（迁入记录的 lead 必属斗门珠峰）
      const refIds = Object.values(idmap.all("referral"));
      if (refIds.length > 0) {
        const wrong = await tx.referral.count({ where: { id: { in: refIds }, lead: { campusId: { not: campusId } } } });
        if (wrong > 0) throw new Error(`归属校验失败：${wrong} 条转介绍的 lead 不属${cfg.campusName}（回滚）`);
        console.log(`   ✅ 归属校验：迁入转介绍全部挂${cfg.campusName} lead`);
      }
    });

    console.log(`\n统计: 新建 ${stats.created} / 更新 ${stats.updated} / 跳过(无lead) ${stats.skipNoLead}`);
    if (opts.apply) { idmap.save(); console.log(`\n✅ 已写入 ${opts.target} 并保存 idmap（${idmap.fileName()}）`); }
    else console.log(`\n🟢 dry-run 完成（已回滚）`);
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error("❌ 迁移失败:", e.message); process.exit(1); });
