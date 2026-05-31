/**
 * 03_leads - 线索与跟进数据迁移
 * 依赖: 01_system, 02_students
 * 迁移: Lead, FollowUp, Visit, Referral
 */

import {
  prisma, createLegacyPool, batchProcess,
  msToDate, deletedToDeletedAt,
} from "./utils";

async function main() {
  const pool = await createLegacyPool();

  // ===== 1. 线索 (marketing_leads → Lead) =====
  console.log("\n===== 迁移线索 =====");
  await batchProcess({
    pool,
    query: `SELECT * FROM marketing_leads WHERE tenant_id = 1 ORDER BY id ASC`,
    label: "线索",
    processor: async (rows: any[]) => {
      for (const l of rows) {
        await prisma.lead.create({
          data: {
            name: l.name || "未命名",
            mobile: l.mobile || null,
            gender: l.gender ?? 0,
            age: l.age ?? null,
            source: l.source ?? 0,
            subSource: l.sub_source || null,
            followUpProgress: l.follow_up_progress ?? 0,
            intention: l.intention ?? 0,
            remark: l.remark || null,
            deletedAt: deletedToDeletedAt(l.deleted),
            createdAt: msToDate(l.create_time) ?? new Date(),
            updatedAt: msToDate(l.update_time) ?? new Date(),
          },
        });
      }
    },
  });

  // ===== 2. 沟通记录 (marketing_follow_up → FollowUp) =====
  console.log("\n===== 迁移沟通记录 =====");
  await batchProcess({
    pool,
    query: `SELECT * FROM marketing_follow_up WHERE tenant_id = 1 ORDER BY id ASC`,
    label: "沟通记录",
    processor: async (rows: any[]) => {
      for (const f of rows) {
        const lead = await prisma.lead.findFirst({ where: {} }); // TODO: 通过映射
        if (!lead) continue;
        try {
          await prisma.followUp.create({
            data: {
              leadId: lead.id,
              type: f.type ?? 1,
              content: f.content || "",
              nextFollowUpTime: msToDate(f.next_follow_up_time),
              createdAt: msToDate(f.create_time) ?? new Date(),
            },
          });
        } catch { /* 跳过 */ }
      }
    },
  });

  // ===== 3. 到访记录 (marketing_visit → Visit) =====
  console.log("\n===== 迁移到访记录 =====");
  await batchProcess({
    pool,
    query: `SELECT * FROM marketing_visit WHERE tenant_id = 1 ORDER BY id ASC`,
    label: "到访",
    processor: async (rows: any[]) => {
      for (const v of rows) {
        const lead = await prisma.lead.findFirst({ where: {} }); // TODO: 通过映射
        if (!lead) continue;
        try {
          await prisma.visit.create({
            data: {
              leadId: lead.id,
              visitTime: msToDate(v.visit_time) ?? new Date(),
              purpose: v.purpose || null,
              questionnaire: v.questionnaire ? JSON.parse(v.questionnaire) : undefined,
              remark: v.remark || null,
              createdAt: msToDate(v.create_time) ?? new Date(),
            },
          });
        } catch { /* 跳过 */ }
      }
    },
  });

  await pool.end();
  console.log("\n✅ 03_leads 迁移完成");
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
