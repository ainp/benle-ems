/**
 * verify-migrate-phase8 — 教务层迁移通用验证（参数化 dept，期望值查旧库实时算）
 *
 *   dev:  npx tsx scripts/verify-migrate-phase8.ts --dept=113
 *   prod: ssh -f -N -L 15432:127.0.0.1:21432 deploy@ems.ben-le.cn
 *         npx tsx scripts/verify-migrate-phase8.ts --dept=113 --prod
 *
 * 期望值口径与 08a-08e 旧库查询 + parseSeasonTag【逐字一致】：
 *   班级 classes_info(deleted=0,dept)            学生 classes_student(cs.deleted=0,ci.deleted=0,dept)
 *   教师 classes_teacher(ct.deleted=0,…)         排课 classes_schedule(sc.deleted=0,…)
 *   考勤 classes_attendance(ca.deleted=0,…)       全年班 = parseSeasonTag(season_tag).season===null
 *
 * 断言分级：
 *   - 精确（无跳过）：班级数 / 已结课 / 全年班 / 排课数 == 旧库
 *   - 容差（跨校区映射跳过）：学生/教师 ≥90%、考勤 ≥95%（打印实际 skipped delta）
 *   - 不变量（硬）：onUnpaid=0 / consumedHours≤periodHours / 已结课期≥80%有消耗 / 排课↔考勤关联 / 班级详情闭环 / org 一致
 */
import { config } from "dotenv";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import mysql from "mysql2/promise";
import { PrismaClient } from "@prisma/client";
import { getCampusConfig, isDirect } from "./migrate-legacy/campus-config";
import { parseSeasonTag } from "./migrate-legacy/lib/season";

// 先加载 dev 环境拿 LEGACY_* + dev PG；旧库查询全部在 prod override 之前完成（避免 env 被覆盖）
config({ path: ".env.development.local" });

const argv = process.argv.slice(2);
const isProd = argv.includes("--prod");
const dept = parseInt(argv.find((a) => a.startsWith("--dept="))?.split("=")[1] ?? "", 10);
if (Number.isNaN(dept)) {
  console.error("❌ --dept=<旧库 dept_id> 必填（如 --dept=113）");
  process.exit(1);
}
const cfg = getCampusConfig(dept);
const target = isProd ? "prod" : "dev";
const sfx = dept === 114 ? "" : `.d${dept}`; // 114 无后缀（模板校区），与 etl.ts/编排器一致

const IDMAP_DIR = join(process.cwd(), "scripts", "migrate-legacy", "_idmap");

/** 加载某阶段 idmap 的内层映射（旧 id → 新 id），返回旧 id 字符串 Set */
function loadIdmapKeys(phase: string, inner: string): Set<string> {
  const file = join(IDMAP_DIR, `${phase}.${target}${sfx}.json`);
  const obj = JSON.parse(readFileSync(file, "utf8"));
  return new Set(Object.keys(obj[inner] ?? obj));
}

/**
 * 跨 dept 全局学生 idmap 旧 id Set：合并 _idmap 下所有 03_students.<target>[.d<dept>].json 的 student 键。
 * 与 etl.IdMapStore.loadGlobalStudentMap 同口径 —— 08b/08e/08f 用全局兜底解析「跨校区借读」学生，
 * 故学生/考勤期望值须用全局集合（本校区 ∪ 借读生）而非单 dept，否则会把已正确迁入的借读关系误判为缺失。
 */
function loadGlobalStudentKeys(): Set<string> {
  const merged = new Set<string>();
  if (!existsSync(IDMAP_DIR)) return merged;
  const re = new RegExp(`^03_students\\.${target}(\\.d\\d+)?\\.json$`);
  for (const f of readdirSync(IDMAP_DIR).filter((n) => re.test(n))) {
    const obj = JSON.parse(readFileSync(join(IDMAP_DIR, f), "utf8"));
    for (const k of Object.keys(obj.student ?? {})) merged.add(k);
  }
  return merged;
}

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log(`  ✅ ${m}`); } else { fail++; console.log(`  ❌ ${m}`); } };

(async () => {
  // ========== ① 旧库期望值（与各 08 脚本逐字一致）==========
  const legacy = await mysql.createConnection({
    host: process.env.LEGACY_DB_HOST,
    port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
    user: process.env.LEGACY_DB_USER,
    password: process.env.LEGACY_DB_PASSWORD,
    database: process.env.LEGACY_DB_NAME,
  });
  const one = async (sql: string, p: unknown[]): Promise<number> =>
    Number((((await legacy.query(sql, p)) as [Array<{ n: number }>, unknown])[0])[0].n);

  // 班级/排课属本 dept、无跨实体跳过 → 计数即精确期望
  const expCls = await one(`SELECT COUNT(*) n FROM classes_info WHERE deleted=0 AND dept_id=?`, [dept]);
  const expEnded = await one(`SELECT COUNT(*) n FROM classes_info WHERE deleted=0 AND dept_id=? AND status=4`, [dept]);
  const expSch = await one(
    `SELECT COUNT(*) n FROM classes_schedule sc JOIN classes_info ci ON ci.id=sc.classes_id
     WHERE sc.deleted=0 AND ci.deleted=0 AND ci.dept_id=?`, [dept]);
  // 全年班 = parseSeasonTag(season_tag).season===null（复用迁移同一函数，逐字一致）
  const [tagRows] = (await legacy.query(
    `SELECT season_tag FROM classes_info WHERE deleted=0 AND dept_id=?`, [dept])) as [Array<{ season_tag: string | null }>, unknown];
  const expNullSeason = tagRows.filter((r) => parseSeasonTag(r.season_tag).season === null).length;

  // 学生/教师/考勤：用迁移自身 idmap 精确预测可迁集合（== 08b/08c/08e 落库逻辑）。
  //   学生用**全局** idmap（本校区 ∪ 跨校区借读）——08b/08e/08f 已用全局兜底解析借读生，期望须同口径；
  //   仅「全局也无」（学籍 dept 不在迁移范围）才真正跳过。教师用本 dept idmap 即可（02_users 设计上
  //   已把本校区班级引用的借读教师纳入本 dept idmap，无孤儿问题）。
  const stuIds = loadGlobalStudentKeys();
  const usrIds = loadIdmapKeys("02_users", "user");
  const [stuRows] = (await legacy.query(
    `SELECT cs.classes_id cid, cs.student_id sid FROM classes_student cs JOIN classes_info ci ON ci.id=cs.classes_id
     WHERE cs.deleted=0 AND ci.deleted=0 AND ci.dept_id=?`, [dept])) as [Array<{ cid: number; sid: number }>, unknown];
  const [teaRows] = (await legacy.query(
    `SELECT ct.classes_id cid, ct.user_id uid FROM classes_teacher ct JOIN classes_info ci ON ci.id=ct.classes_id
     WHERE ct.deleted=0 AND ci.deleted=0 AND ci.dept_id=?`, [dept])) as [Array<{ cid: number; uid: number }>, unknown];
  // 考勤：排课须存活（sc.deleted=0）+ 学生须已迁；08e 无去重（按行 createMany）
  const [attRows] = (await legacy.query(
    `SELECT ca.student_id sid FROM classes_attendance ca JOIN classes_info ci ON ci.id=ca.classes_id
     JOIN classes_schedule sc ON sc.id=ca.schedule_id
     WHERE ca.deleted=0 AND ci.deleted=0 AND sc.deleted=0 AND ci.dept_id=?`, [dept])) as [Array<{ sid: number }>, unknown];
  await legacy.end();

  // 08b/08c 经 @@unique([classId,studentId])/([classId,userId]) 去重；08e 不去重
  const expStu = new Set(stuRows.filter((r) => stuIds.has(String(r.sid))).map((r) => `${r.cid}|${r.sid}`)).size;
  const expTea = new Set(teaRows.filter((r) => usrIds.has(String(r.uid))).map((r) => `${r.cid}|${r.uid}`)).size;
  const expAtt = attRows.filter((r) => stuIds.has(String(r.sid))).length;
  // 全局 idmap 也无 = 学籍 dept 不在迁移范围（真正无法迁，非借读）；借读生已被全局集合纳入期望。
  const stuSkipOutOfRange = new Set(stuRows.filter((r) => !stuIds.has(String(r.sid))).map((r) => String(r.sid))).size;
  const attMigratable = attRows.length; // 排课存活的考勤总数（含全局无法解析的学生）
  const exp = { cls: expCls, ended: expEnded, sch: expSch, stu: expStu, tea: expTea, att: expAtt };

  // ========== ② 目标库连接 ==========
  let url: string;
  if (isProd) {
    config({ path: ".env.production.local", override: true }); // 覆盖 POSTGRES_*（旧库查询已结束，安全）
    url = `postgresql://${process.env.POSTGRES_USER}:${process.env.POSTGRES_PASSWORD}@127.0.0.1:15432/${process.env.POSTGRES_DB}?schema=public`;
  } else {
    url = process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? "";
  }
  const prisma = new PrismaClient({ datasourceUrl: url });

  try {
    // 校区名 = campusName+"校区"（精确名 + org code 双锚，消除「东莞」vs「东莞星河城」歧义）
    const campus = await prisma.campus.findFirst({
      where: { name: `${cfg.campusName}校区`, organization: { is: { code: cfg.orgCode } } },
      include: { organization: { select: { code: true, name: true } } },
    });
    if (!campus) {
      console.error(`❌ 未找到校区「${cfg.campusName}」（dept=${dept}），基础层是否已迁？`);
      process.exit(1);
    }
    console.log(`${isProd ? "PROD" : "DEV"} 校区: ${campus.name}  org=${campus.organization?.code}（${cfg.orgName} / ${isDirect(cfg) ? "直营·HQ" : "加盟·RLS"}）`);
    console.log(`旧库 idmap 精确期望: 班级 ${exp.cls}（已结课 ${exp.ended} / 全年班 ${expNullSeason}）· 学生 ${exp.stu} · 教师 ${exp.tea} · 排课 ${exp.sch} · 考勤 ${exp.att}`);
    console.log(`  （学生用全局 idmap 含跨校区借读；学籍 dept 不在迁移范围的 ${stuSkipOutOfRange} 人无法迁，其考勤 ${attMigratable - exp.att} 条同步不计）\n`);

    const cId = campus.id;

    // ========== ③ 数量一致（精确）==========
    console.log("== ① 数量一致（精确，== 旧库）==");
    const clsN = await prisma.class.count({ where: { campusId: cId, deletedAt: null } });
    ok(clsN === exp.cls, `班级 = ${clsN}（期望 ${exp.cls}）`);
    const endedN = await prisma.class.count({ where: { campusId: cId, deletedAt: null, status: 3 } });
    ok(endedN === exp.ended, `已结课(status=3) = ${endedN}（期望 ${exp.ended}）`);
    const annualN = await prisma.class.count({ where: { campusId: cId, deletedAt: null, season: null } });
    ok(annualN === expNullSeason, `全年班(season=null) = ${annualN}（期望 ${expNullSeason}）`);
    const schN = await prisma.schedule.count({ where: { campusId: cId, deletedAt: null } });
    ok(schN === exp.sch, `排课 = ${schN}（期望 ${exp.sch}）`);

    // ========== ④ 数量精确（idmap 预测可迁集合，== 落库）==========
    console.log("\n== ② 数量精确（idmap 预测可迁集合，== 旧库）==");
    const stuN = await prisma.classStudent.count({ where: { class: { campusId: cId } } });
    ok(stuN === exp.stu, `班级学生 = ${stuN}（期望 ${exp.stu}）`);
    const teaN = await prisma.classTeacher.count({ where: { class: { campusId: cId } } });
    ok(teaN === exp.tea, `班级教师 = ${teaN}（期望 ${exp.tea}）`);
    const attN = await prisma.attendance.count({ where: { schedule: { campusId: cId } } });
    ok(attN === exp.att, `考勤 = ${attN}（期望 ${exp.att}）`);

    // ========== ⑤ RLS / org 一致 ==========
    console.log("\n== ③ org 一致（RLS 隔离正确）==");
    const orgMismatch = await prisma.class.count({ where: { campusId: cId, deletedAt: null, organizationId: { not: campus.organizationId } } });
    ok(orgMismatch === 0, `班级 organizationId 全部 == 校区 org（错配 ${orgMismatch}）`);
    const schOrgMismatch = await prisma.schedule.count({ where: { campusId: cId, deletedAt: null, organizationId: { not: campus.organizationId } } });
    ok(schOrgMismatch === 0, `排课 organizationId 全部 == 校区 org（错配 ${schOrgMismatch}）`);
    ok(campus.organization?.code === cfg.orgCode, `校区 org code = ${campus.organization?.code}（期望 ${cfg.orgCode}）`);

    // ========== ⑥ 排课↔考勤关联 ==========
    console.log("\n== ④ 排课↔考勤关联 ==");
    const schedWithAtt = await prisma.schedule.findFirst({
      where: { campusId: cId, attendances: { some: {} } },
      include: { _count: { select: { attendances: true } } },
    });
    ok((schedWithAtt?._count.attendances ?? 0) > 0, `排课关联考勤: 样本 ${schedWithAtt?._count.attendances ?? 0} 条`);

    // ========== ⑦ 班级详情闭环（getClassStudents 取数 = 截图复现）==========
    console.log("\n== ⑤ 班级详情闭环（学员 + ClassHour 剩余课时）==");
    // 优先取「进行中 + 在读学员」班；小校区可能全已结课（status=3）→ 降级到任意有在读学员的班，
    // 仍无则降级到任意有学员的班（仅结构性验证 getClassStudents 取数链，不强求非零剩余）。
    const sample =
      (await prisma.class.findFirst({
        where: { campusId: cId, deletedAt: null, status: { in: [0, 1, 2] }, courseId: { not: null }, classStudents: { some: { status: 1 } } },
        orderBy: { startTime: "desc" },
      })) ??
      (await prisma.class.findFirst({
        where: { campusId: cId, deletedAt: null, courseId: { not: null }, classStudents: { some: { status: 1 } } },
        orderBy: { startTime: "desc" },
      })) ??
      (await prisma.class.findFirst({
        where: { campusId: cId, deletedAt: null, courseId: { not: null }, classStudents: { some: {} } },
        orderBy: { startTime: "desc" },
      }));
    if (sample) {
      const active = await prisma.classStudent.findMany({
        where: { classId: sample.id, status: 1 }, include: { student: { select: { name: true } } },
      });
      const enrollments = active.length > 0 ? active
        : await prisma.classStudent.findMany({ where: { classId: sample.id }, include: { student: { select: { name: true } } } });
      const allEnded = active.length === 0; // 全已结课校区：样本班无在读学员
      ok(enrollments.length > 0, `样本班 [${sample.name?.slice(0, 26)}] 学员 ${enrollments.length} 名${allEnded ? "（全已结课，取历史学员）" : "（在读）"}`);
      const studentIds = enrollments.map((e) => e.studentId);
      const hours = await prisma.classHour.groupBy({
        by: ["studentId"], where: { studentId: { in: studentIds }, courseId: sample.courseId, deprecated: false },
        _sum: { period: true, periodRemains: true },
      });
      const hourMap = new Map(hours.map((h) => [h.studentId, h._sum.periodRemains ?? 0]));
      const withRemain = enrollments.filter((e) => (hourMap.get(e.studentId) ?? 0) > 0);
      // 硬断言：getClassStudents 取数链通 —— 学员关联到该课程 ClassHour 账户（命中证明课程/学员映射正确）。
      // 剩余课时多少是数据本身（在读班通常非零=截图"本季度剩余课时"；已结课/消耗完为 0 也正确显示）。
      ok(hours.length > 0, `学员关联 ClassHour 账户 ${hours.length} 个（非零剩余 ${withRemain.length} 名${allEnded ? "·全已结课" : ""}）`);
      const teachers = await prisma.classTeacher.findMany({ where: { classId: sample.id }, include: { user: { select: { nickname: true } } } });
      ok(teachers.length > 0, `主讲教师: ${teachers.map((t) => t.user?.nickname).filter(Boolean).join(", ") || "(关联存在)"}`);
    } else {
      ok(false, "未找到任何有学员的班级（数据异常？）");
    }

    // ========== ⑧ 回填 + consumedHours 防资损 ==========
    console.log("\n== ⑥ 回填订单期 + consumedHours 防资损 ==");
    const backfilled = await prisma.orderItemPeriod.count({ where: { classId: { not: null }, class: { campusId: cId } } });
    ok(backfilled > 0, `回填订单期 = ${backfilled}（>0）`);
    const onUnpaid = await prisma.orderItemPeriod.count({
      where: { classId: { not: null }, class: { campusId: cId }, orderItem: { order: { status: { notIn: [5, 10, 20] } } } },
    });
    ok(onUnpaid === 0, `无待支付/取消/退费期被回填（= ${onUnpaid}）`);
    const consumed = await prisma.orderItemPeriod.count({ where: { classId: { not: null }, class: { campusId: cId }, consumedHours: { gt: 0 } } });
    ok(consumed > 0, `回填期 consumedHours>0 = ${consumed}（反映历史消耗，防资损）`);
    const ended = await prisma.orderItemPeriod.findMany({
      where: { classId: { not: null }, class: { campusId: cId, status: 3 } }, select: { periodHours: true, consumedHours: true },
    });
    ok(ended.every((p) => p.consumedHours <= p.periodHours), `consumedHours ≤ periodHours（clamp 生效，共 ${ended.length} 已结课期）`);
    if (ended.length > 0) {
      const endedConsumed = ended.filter((p) => p.consumedHours > 0).length;
      ok(endedConsumed >= ended.length * 0.8, `已结课期有消耗 ${endedConsumed}/${ended.length}（≥80%，防"满额剩余被整额退"）`);
    }

    console.log(`\n═══ ${isProd ? "PROD" : "DEV"} dept=${dept}（${cfg.campusName}）: ${pass} 通过 / ${fail} 失败 ═══`);
    process.exit(fail ? 1 : 0);
  } finally {
    await prisma.$disconnect();
  }
})().catch((e) => {
  console.error("❌ 验证异常:", e);
  process.exit(1);
});
