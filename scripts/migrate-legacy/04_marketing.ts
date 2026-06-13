/**
 * 04_marketing - Phase 3b：线索 + 跟进 + 到访
 *
 * Lead（受RLS，一生一线索 studentId@unique）+ FollowUp（不受RLS）+ Visit（受RLS）。
 * 范围：leads campus=114（1081，一对一）；follow/visit 按 student_id ∈ 已迁学生（118/726）。
 * 引用：student→Phase3a idmap、user→Phase2 idmap（未迁用户置 null）、follow/visit.leadId 经 student→lead 映射。
 *
 *   npx tsx scripts/migrate-legacy/04_marketing.ts                 # dry-run + dev
 *   npx tsx scripts/migrate-legacy/04_marketing.ts --prod --apply  # 写 prod
 */
import {
  parseEtlOptions, banner, getPrisma, getLegacyConn, IdMapStore,
  ensureProdBackup, runInTx, assertVisibleInTx,
} from "./lib/etl";
import { getCampusConfig } from "./campus-config";

// DEPT 改由 main 内 opts.deptId 提供（--dept 参数化）
const toBool = (v: any) => (Buffer.isBuffer(v) ? v[0] === 1 : Number(v) === 1);
const parseJson = (v: any) => { if (v == null) return null; if (typeof v === "object") return v; try { return JSON.parse(v); } catch { return null; } };

async function main() {
  const opts = parseEtlOptions("04_marketing");
  banner(opts);
  ensureProdBackup(opts);

  const cfg = getCampusConfig(opts.deptId);
  const DEPT = opts.deptId;
  const idmap = new IdMapStore(opts.phase, opts.target, opts.deptId).load();
  const campusSk = idmap.loadFrom("01_org_campus");
  const studentSk = idmap.loadFrom("03_students");
  const userSk = idmap.loadFrom("02_users");
  const campusId = campusSk.dept?.[String(DEPT)];
  const orgId = campusSk.org?.[cfg.orgCode];
  if (!campusId || !orgId) throw new Error("缺 Phase1 idmap");
  const studentMap = studentSk.student || {};
  const userMap = userSk.user || {};
  if (Object.keys(studentMap).length === 0) throw new Error("缺 Phase3a 学生 idmap → 先跑 03_students --apply");
  const newStudent = (oldId: any) => studentMap[String(oldId)];
  // 用户解析：本 dept 02 idmap 优先；未命中再走全局 02 idmap（跨 dept 引用的员工主校区在他 dept）。
  // lessons #286：per-dept idmap 的跨 dept 引用必须全局兜底，否则销售/创建人静默置 null（与 05 跨校区订单同根）。
  const globalUserMap = idmap.loadGlobalUserMap();
  const newUser = (oldId: any) => (oldId != null && (userMap[String(oldId)] ?? globalUserMap[String(oldId)])) || null;
  const stuOldIds = Object.keys(studentMap);

  const legacy = await getLegacyConn();
  const [leads] = await legacy.query<any[]>(
    `SELECT * FROM marketing_leads WHERE campus_id=${DEPT} AND deleted=0 ORDER BY id`);
  const inList = stuOldIds.join(",");
  const [follows] = await legacy.query<any[]>(
    `SELECT * FROM marketing_follow WHERE deleted=0 AND student_id IN (${inList}) ORDER BY id`);
  const [visits] = await legacy.query<any[]>(
    `SELECT * FROM marketing_visit WHERE deleted=0 AND student_id IN (${inList}) ORDER BY id`);
  await legacy.end();
  console.log(`待迁: leads ${leads.length} / follow ${follows.length} / visit ${visits.length}`);

  const prisma = getPrisma(opts);
  const stats = { leadC: 0, leadU: 0, leadSkip: 0, follow: 0, visit: 0, nullSales: 0, salesRescued: 0 };
  try {
    await runInTx(prisma, opts, async (tx) => {
      const studentToLead = new Map<string, string>(); // oldStudentId → newLeadId

      // ---- Lead（upsert by studentId）----
      for (const l of leads) {
        const sid = newStudent(l.student_id);
        if (!sid) { stats.leadSkip++; continue; }
        const salesUserId = newUser(l.sales_user_id);
        if (l.sales_user_id) {
          if (!salesUserId) stats.nullSales++;                                   // 销售员工全局未迁 → 归属丢失（根因见 02 漏迁清单）
          else if (!userMap[String(l.sales_user_id)]) stats.salesRescued++;      // 本 dept 未命中、全局兜底救回（跨 dept 销售）
        }
        const data = {
          campusId, organizationId: orgId,
          channel: (l.channel as string) || null, channelDetail: (l.detail_channel as string) || (l.custom_channel as string) || null,
          followUpProgress: Number(l.follow_up_progress) || 0, intention: Number(l.intention) || 0,
          achievementStatus: l.level != null ? String(l.level) : null,
          salesUserId, telemarketingUserId: newUser(l.telemarketing_user_id), marketerUserId: newUser(l.marketer_user_id),
          remark: (l.remark as string) || null,
          firstTouchedAt: l.registered_time ? new Date(l.registered_time) : null,
          lastFollowUpAt: l.last_attendance_date ? new Date(l.last_attendance_date) : null,
          createdById: newUser(l.creator),
        };
        const lead = await tx.lead.upsert({
          where: { studentId: sid }, update: data, create: { studentId: sid, ...data },
        });
        if (lead.createdAt.getTime() === lead.updatedAt.getTime()) stats.leadC++; else stats.leadU++;
        studentToLead.set(String(l.student_id), lead.id);
        idmap.set("lead", String(l.id), lead.id);
      }

      // ---- FollowUp（idmap 幂等）----
      for (const f of follows) {
        const sid = newStudent(f.student_id);
        if (!sid) continue;
        const data = {
          studentId: sid, leadId: studentToLead.get(String(f.student_id)) || null, campusId,
          contactType: Number(f.contact_type) || 1, intention: f.intention != null ? Number(f.intention) : null,
          followUpProgress: f.follow_up_progress != null ? Number(f.follow_up_progress) : null,
          detail: (f.detail as string) || null, result: (f.result as string) || null,
          followTime: f.follow_time ? new Date(f.follow_time) : null, booked: toBool(f.booked),
          imageList: parseJson(f.img_list), noticeTime: f.notice_time ? new Date(f.notice_time) : null,
          remark: (f.remark as string) || null, createdById: newUser(f.creator),
        };
        const oldId = String(f.id);
        const ex = idmap.get("followup", oldId);
        if (ex) await tx.followUp.update({ where: { id: ex }, data });
        else { const r = await tx.followUp.create({ data }); idmap.set("followup", oldId, r.id); }
        stats.follow++;
      }

      // ---- Visit（受 RLS，idmap 幂等）----
      for (const v of visits) {
        const sid = newStudent(v.student_id);
        if (!sid) continue;
        const data = {
          studentId: sid, leadId: studentToLead.get(String(v.student_id)) || null, campusId, organizationId: orgId,
          visitedTime: v.visited_time ? new Date(v.visited_time) : new Date(),
          startTime: v.start_time ? new Date(v.start_time) : null, endTime: v.end_time ? new Date(v.end_time) : null,
          validTurn: toBool(v.valid_turn), questionnaire: parseJson(v.questionnaire),
          parentName: (v.parent_name as string) || null, parentRelation: (v.parent_relation as string) || null,
          parentProfession: (v.parent_profession as string) || null,
          remark: (v.remark as string) || null, createdById: newUser(v.creator),
        };
        const oldId = String(v.id);
        const ex = idmap.get("visit", oldId);
        if (ex) await tx.visit.update({ where: { id: ex }, data });
        else { const r = await tx.visit.create({ data }); idmap.set("visit", oldId, r.id); }
        stats.visit++;
      }

      // ---- 安全门禁 ----
      // Lead + Visit 受 RLS → 切 ems_app + HQ 上下文断言可见
      const leadIds = Object.values(idmap.all("lead"));
      const visitIds = Object.values(idmap.all("visit"));
      await assertVisibleInTx(tx, orgId, async (vtx) => {
        const lr = await vtx.$queryRawUnsafe<{ n: number }[]>(`SELECT COUNT(*)::int n FROM leads WHERE id = ANY($1)`, leadIds);
        const vr = await vtx.$queryRawUnsafe<{ n: number }[]>(`SELECT COUNT(*)::int n FROM visits WHERE id = ANY($1)`, visitIds);
        // 期望值取 distinct：Lead 按 studentId @unique upsert，学生 dedup 时多个旧 lead 会映射到同一新 lead
        // （与 03_students.ts distinctTargets 同款 dedup 脆弱性修复）；Visit 当前按 oldId 幂等不重复，防御性一致加固。
        return [
          { label: "Lead RLS 可见", actual: lr[0].n, expected: new Set(leadIds).size },
          { label: "Visit RLS 可见", actual: vr[0].n, expected: new Set(visitIds).size },
        ];
      });
      // FollowUp 不受 RLS → 归属断言（campusId 全 114）
      const fuWrong = await tx.followUp.count({ where: { id: { in: Object.values(idmap.all("followup")) }, campusId: { not: campusId } } });
      if (fuWrong > 0) throw new Error(`FollowUp 归属校验失败：${fuWrong} 条 campusId != ${cfg.campusName}（回滚）`);
      console.log(`   ✅ FollowUp 归属校验：全部 campusId=${cfg.campusName}`);
    });

    console.log(`\n统计: Lead 新建 ${stats.leadC}/更新 ${stats.leadU}/跳过 ${stats.leadSkip} | FollowUp ${stats.follow} | Visit ${stats.visit}`);
    console.log(`  销售归属: 跨 dept 全局兜底救回 ${stats.salesRescued} | 仍置 null ${stats.nullSales}（根因=销售员工未迁，见 tasks/review_migration_silent_drops.md P2 + 02 --orphans-only 补迁）`);
    if (opts.apply) { idmap.save(); console.log(`\n✅ 已写入 ${opts.target} 并保存 idmap（${idmap.fileName()}）`); }
    else console.log(`\n🟢 dry-run 完成（已回滚）`);
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error("❌ 迁移失败:", e.message); process.exit(1); });
