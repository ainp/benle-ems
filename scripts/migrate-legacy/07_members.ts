/**
 * 07_members - 家长会员账号迁移（Phase 7）：member_user → MemberUser + 回填 Student.memberUserId
 *
 * 旧库：student_info.user_id → member_user.id（家长会员账号，非员工 system_users）。
 * 新库：MemberUser 是**全局账号**（无 organizationId/campusId，跨校区共享）→ 必须全局去重建。
 *   探查（00o）证据：30 个家长跨 2 个已迁校区有娃；一家长最多 11 娃。
 *
 * 设计（用户确认，详见 tasks/plan_p6_jingan_113.md §七）：
 *  - 编排：按 --dept=N 各跑一次（114/122/113），**member idmap 全局无后缀**（复用 06_products 范式：
 *    构造 IdMapStore 不传 deptId → 默认无后缀单份）→ 跨校区共享家长第二/三次 idmap 命中复用、天然去重。
 *    student idmap 则按当前 dept 构造（03_students.<target>.d<dept>），只回填本校区学生。
 *  - 幂等/播种语义（Codex stop-time）：账号**仅 create 一次写字段**；idmap 命中 / mobile 兜底复用一律
 *    **只补映射、绝不回写**——账号建成后归家长所有（小程序绑定后自维护），重跑回写会覆盖家长自填资料
 *    或别处自建的既有账号。mobile 兜底命中现有 MemberUser（自建/历史/别校区建）即复用其 id；
 *    lessons #148 新库允许一手机号多 MemberUser。如需改字段映射后重迁：删 idmap+记录再迁。
 *  - 字段：mobile/nickname/name/avatar/email/sex/idNo/birthday/areaId/status/mark 直迁；
 *    微信 openid 留 null（旧库无，家长首次小程序登录按 mobile 自动绑，lessons #148/149）；
 *    password 丢弃（新库 MemberUser 无密码字段，家长走微信）；会员积分/等级体系不迁（新库无）。
 *  - 门禁：MemberUser/Student 回填均**全局表无 RLS** → 归属断言（本 dept 有家长的学生 memberUserId
 *    全部非空且 ∈ 本次 member 集合 + 计数对齐），不走 assertVisibleInTx。
 *
 *   npx tsx scripts/migrate-legacy/07_members.ts --dept=114                 # dry-run + dev
 *   npx tsx scripts/migrate-legacy/07_members.ts --dept=114 --apply         # 写 dev
 *   npx tsx scripts/migrate-legacy/07_members.ts --dept=114 --prod --apply  # 写 prod（先开隧道+设 PROD_DIRECT_URL）
 */
import {
  parseEtlOptions, banner, getPrisma, getLegacyConn, IdMapStore,
  ensureProdBackup, runInTx,
} from "./lib/etl";
import { getCampusConfig } from "./campus-config";
import type { Prisma } from "@prisma/client";

const toDate = (v: unknown): Date | null => (v ? new Date(v as string) : null);
const str = (v: unknown): string | null => {
  const s = v == null ? "" : String(v).trim();
  return s === "" ? null : s;
};
// 旧 yudao status：0=正常 → 新 1启用；非0 → 新 0禁用（与 02_users mapStatus 一致）
const mapStatus = (s: unknown) => (Number(s) === 0 ? 1 : 0);

async function main() {
  const opts = parseEtlOptions("07_members");
  banner(opts);
  ensureProdBackup(opts);

  const cfg = getCampusConfig(opts.deptId);
  const DEPT = opts.deptId;

  // member idmap：全局无后缀（复用 06_products 范式，不传 deptId）→ 跨 dept 累积去重
  const memberMap = new IdMapStore(opts.phase, opts.target).load();
  // student idmap：按当前 dept 加载，回填本校区学生
  const studentSk = new IdMapStore("03_students", opts.target, DEPT).load();
  const stuMap = studentSk.all("student"); // 旧 studentId → 新 studentId
  if (Object.keys(stuMap).length === 0) {
    throw new Error(`缺 03_students idmap（${cfg.campusName} dept=${DEPT}）→ 请先迁该校区学生`);
  }
  const oldStudentIds = Object.keys(stuMap);

  // ---- 旧库读取 ----
  const legacy = await getLegacyConn();
  // 本 dept 待迁学生的家长关联（user_id 非空）
  const [stuRows] = await legacy.query<any[]>(
    `SELECT id, user_id FROM student_info
     WHERE id IN (${oldStudentIds.join(",")}) AND deleted=0 AND user_id IS NOT NULL AND user_id<>0`,
  );
  // 旧 studentId → 旧 memberId
  const memberByStudent = new Map<string, string>();
  const memberIdSet = new Set<string>();
  for (const r of stuRows) {
    memberByStudent.set(String(r.id), String(r.user_id));
    memberIdSet.add(String(r.user_id));
  }
  // member_user 详情（去重后）
  const memberIds = [...memberIdSet];
  const [members] = memberIds.length
    ? await legacy.query<any[]>(
        `SELECT id, mobile, nickname, name, avatar, email, id_no, sex, birthday, area_id, status, mark
         FROM member_user WHERE id IN (${memberIds.join(",")}) AND deleted=0`)
    : [[] as any[]];
  await legacy.end();
  const memberById = new Map<string, any>(members.map((m) => [String(m.id), m]));

  // 旧库 member 已删但仍被学生引用 → 无详情，回填时跳过并计入
  const danglingMembers = memberIds.filter((id) => !memberById.has(id));

  console.log(`\n${cfg.campusName} dept=${DEPT}: 待迁学生 ${oldStudentIds.length} / 有家长学生 ${memberByStudent.size}` +
    ` / distinct家长 ${memberIds.length}（有效 ${memberById.size} / 已删悬挂 ${danglingMembers.length}）`);

  const stats = { memberCreated: 0, memberReused: 0, memberExisting: 0, studentBackfilled: 0, skipDangling: 0 };
  const prisma = getPrisma(opts);
  try {
    await runInTx(prisma, opts, async (tx) => {
      // ---- 1. 建/复用 MemberUser ----
      // 语义（Codex stop-time）：MemberUser 账号迁移**仅播种一次**——只有 create 写字段；账号建成后归
      //   家长所有（经小程序按 mobile 绑定后自维护昵称/头像等）。故 idmap 命中（本次/既往/跨校区共享）
      //   与 mobile 兜底复用一律**只补映射、绝不回写字段**。否则重跑会用旧库值覆盖：① 别处自建的既有
      //   家长账号 ② 我们建后又被家长改过的账号——两者皆为家长自填资料，迁移无权回写。
      //   ⚠️ 旧实现把"既存账号"写进 idmap 后，重跑走 update 分支击穿了首跑的"复用不覆盖"保护。
      //   如需修正字段映射后重迁：删 idmap + 对应记录再迁，不靠 update 回写。
      for (const m of members) {
        const oldId = String(m.id);
        // 已映射（本次/既往迁移已建，含跨校区共享）→ 仅保留映射，不回写
        if (memberMap.get("member", oldId)) { stats.memberExisting++; continue; }
        // mobile 兜底：命中现有 MemberUser（家长自建/历史/别校区迁移建）→ 复用 id，不回写字段
        const mobile = str(m.mobile);
        if (mobile) {
          const dup = await tx.memberUser.findFirst({ where: { mobile }, select: { id: true } });
          if (dup) {
            memberMap.set("member", oldId, dup.id);
            stats.memberReused++;
            continue;
          }
        }
        // 全新家长 → create（**唯一**写字段处）
        const data: Prisma.MemberUserUncheckedCreateInput = {
          mobile,
          nickname: str(m.nickname),
          name: str(m.name),
          avatar: str(m.avatar),
          email: str(m.email),
          idNo: str(m.id_no),
          sex: m.sex != null ? Number(m.sex) : null,
          birthday: toDate(m.birthday),
          areaId: m.area_id != null ? String(m.area_id) : null,
          status: mapStatus(m.status),
          mark: str(m.mark),
          // 微信字段 null：旧库无 openid，家长首次小程序登录按 mobile 自动绑（lessons #148/149）
        };
        const created = await tx.memberUser.create({ data });
        memberMap.set("member", oldId, created.id);
        stats.memberCreated++;
      }

      // ---- 2. 回填 Student.memberUserId（本 dept）----
      // dev 实验漂移自检：idmap 指向的 newStudentId 可能因 dev 反复重建 student 而失效（prod 一次性迁移应为 0）
      const liveCount = await tx.student.count({ where: { id: { in: Object.values(stuMap) } } });
      if (liveCount < oldStudentIds.length) {
        console.log(`   ⚠️ idmap 指向 ${oldStudentIds.length} 学生，库内实存 ${liveCount}` +
          `（漂移 ${oldStudentIds.length - liveCount}，dev 实验所致；prod 应为 0，回填用 updateMany 容错跳过失效 id）`);
      }
      // 按 member 分组 updateMany：同家长多娃一次更新（省语句数）+ 对失效 id 安全（count=0，不抛错）。
      // 不掩盖真不变量——下方归属门禁仍校验"库内存在的应回填学生 memberUserId 全部非空"。
      const studentsByNewMember = new Map<string, string[]>();
      for (const [oldStu, oldMem] of memberByStudent) {
        const newStu = stuMap[oldStu];
        const newMem = memberMap.get("member", oldMem);
        if (!newStu) continue; // 理论不会：oldStu 来自 stuMap
        if (!newMem) { stats.skipDangling++; continue; } // 悬挂 member（旧库已删）→ 学生 memberUserId 留 null
        (studentsByNewMember.get(newMem) ?? studentsByNewMember.set(newMem, []).get(newMem)!).push(newStu);
      }
      for (const [newMem, stuIds] of studentsByNewMember) {
        const res = await tx.student.updateMany({ where: { id: { in: stuIds } }, data: { memberUserId: newMem } });
        stats.studentBackfilled += res.count;
      }

      // ---- 3. 归属门禁（全局表无 RLS）：本 dept 有有效家长的学生，memberUserId 必全部回填且指向本次 member ----
      const expectedBackfillStudents = [...memberByStudent.entries()]
        .filter(([, oldMem]) => memberById.has(oldMem)) // 排除悬挂
        .map(([oldStu]) => stuMap[oldStu]);
      if (expectedBackfillStudents.length) {
        const missing = await tx.student.count({
          where: { id: { in: expectedBackfillStudents }, memberUserId: null },
        });
        if (missing > 0) {
          throw new Error(`归属门禁失败：${missing} 个应回填学生 memberUserId 仍为 null（事务回滚）`);
        }
        // 反向：回填的 memberUserId 必须都是本次 idmap 里的 member（不串到无关账号）
        const validMemberIds = Object.values(memberMap.all("member"));
        const stray = await tx.student.count({
          where: { id: { in: expectedBackfillStudents }, memberUserId: { notIn: validMemberIds } },
        });
        if (stray > 0) {
          throw new Error(`归属门禁失败：${stray} 个学生 memberUserId 指向非本次迁移的 member（事务回滚）`);
        }
        console.log(`   ✅ 归属门禁：${expectedBackfillStudents.length} 个学生 memberUserId 全部回填且指向本次 member`);
      }
    });

    console.log(`\n统计:`);
    console.log(`  MemberUser 新建 ${stats.memberCreated} / mobile复用 ${stats.memberReused} / 已存在跳过(不回写) ${stats.memberExisting}`);
    console.log(`  Student 回填 memberUserId ${stats.studentBackfilled} / 悬挂跳过(member已删) ${stats.skipDangling}`);
    if (opts.apply) {
      memberMap.save();
      console.log(`\n✅ 已写入 ${opts.target} 并保存全局 member idmap（${memberMap.fileName()}）`);
    } else {
      console.log(`\n🟢 dry-run 完成：已回滚未落库。加 --apply 真正执行。`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error("❌ 迁移失败:", e.message); process.exit(1); });
