/**
 * 03_students - Phase 3a：学生 + 学生详情 + 学校关联
 *
 * 范围：student_student_dept(dept=114) 关联的学生（约 1081，主表存在的）。
 * 学校（用户确认）：脏名 → 别名表(_data/school_alias_draft.csv, conf>0 含 subseq) → SchoolDict → CampusSchool → campusSchoolId；未匹配 null。
 * 家长（用户确认）：memberUserId 先 null。
 * 归一化：normalizeSchoolClass 算 normalizedGrade/normalizedClassNo（校英）。
 * students 受 RLS → 必填 organizationId=HQ + 内联 assertVisibleInTx 校验。
 *
 *   npx tsx scripts/migrate-legacy/03_students.ts                 # dry-run + dev
 *   npx tsx scripts/migrate-legacy/03_students.ts --prod --apply  # 写 prod
 */
import {
  parseEtlOptions, banner, getPrisma, getLegacyConn, IdMapStore,
  ensureProdBackup, runInTx, assertVisibleInTx,
} from "./lib/etl";
import { getCampusConfig } from "./campus-config";
import { normalizeSchoolClass } from "../../src/lib/school-class-normalize";
import { reviewedAliasFile, loadReviewedEntries, reviewedMissingInDict, type ReviewedEntry } from "./lib/reviewed-alias";
import { collectRealSchoolNamesFromRow } from "./lib/school-noise";

// DEPT/CITY/命中阈值 改由 main 内 opts.deptId + cfg 提供（--dept 参数化）
// ⚠️ 加盟/新校区：学校别名复核表 + SchoolDict + 命中阈值均为校区特定业务数据，
//    需先按 03b 流程为该城市准备别名复核表 + 字典，命中阈值见 campus-config.minSchoolHits。
const norm = (s: string) => s.trim().replace(/\s+/g, "");

/**
 * 读【人工复核后】的别名表 → Map<dirtyNorm, {name, level}>
 * Codex 要求：低置信(subseq)匹配须经复核才采用，不自动入库。
 * school_alias_reviewed.csv 仅含复核确认的映射（误配/字典缺失的脏名不列入→迁移时 campusSchoolId=null）。
 * 草稿 _data/school_alias_draft.csv 由 03b 生成供复核，不直接用于迁移。
 */
function loadAliasMap(deptId: number): { map: Map<string, { name: string; level: string }>; autoEntries: string[]; entries: ReviewedEntry[] } {
  // reviewed 复核表解析走 lib/reviewed-alias 单一真相源（路径后缀 + CSV 解析口径与编排层守卫一致）
  const entries = loadReviewedEntries(reviewedAliasFile(deptId));
  const m = new Map<string, { name: string; level: string }>();
  const autoEntries: string[] = []; // note 标 `auto:` = build_reviewed_zhuhai 拼装的草稿机器映射（未人工复核，lessons #229）
  for (const e of entries) {
    m.set(norm(e.dirty), { name: e.name, level: e.level });
    if (e.note.includes("auto:")) autoEntries.push(`${e.dirty} → ${e.name} [${e.note}]`);
  }
  return { map: m, autoEntries, entries };
}

/** 按归一化年级选学校字段 */
function pickSchool(ng: number | null, d: any): string | null {
  const pick = (v: any) => (v && String(v).trim() ? String(v).trim() : null);
  if (ng !== null && ng <= -1) return pick(d.nursery_school);
  if (ng !== null && ng >= 1 && ng <= 6) return pick(d.primary_school);
  if (ng !== null && ng >= 7) return pick(d.middle_school);
  return pick(d.nursery_school) || pick(d.primary_school) || pick(d.middle_school) || pick(d.high_school);
}

async function main() {
  const opts = parseEtlOptions("03_students");
  banner(opts);

  const cfg = getCampusConfig(opts.deptId);
  // prod 标定守卫：minSchoolHits<=0 是「学校命中退化门禁关闭」的 dev 临时占位，禁止静默流入 prod。
  // 强制工作流（对齐 113 井岸）：dev 先跑出实际学校命中 → 按「命中 × ~0.9」回填 minSchoolHits → 再 prod。
  if (opts.target === "prod" && opts.apply && cfg.minSchoolHits <= 0 && !cfg.noiseOnly) {
    throw new Error(
      `dept ${opts.deptId} 的 campus-config.minSchoolHits=${cfg.minSchoolHits}（学校命中退化门禁已关闭），拒绝 prod 迁移。\n` +
      `  请先在 dev 跑出实际学校命中数，按「命中 × 0.9」回填 campus-config.minSchoolHits，再执行 prod。`
    );
  }
  if (cfg.noiseOnly) {
    console.log(`⚠️  noiseOnly 校区（dept ${opts.deptId}）：旧库校名 100% 噪声占位、零真实校名 → 学校命中门禁（minSchoolHits）整体跳过，0 命中为预期真实值（reviewed 仅 QS/ZW discard）。`);
  }
  const DEPT = opts.deptId;
  const CITY = cfg.city;
  const MIN_SCHOOL_HITS = cfg.minSchoolHits; // 命中退化门禁下限（按校区字典覆盖度，见 campus-config）
  const { map: aliasMap, autoEntries, entries: reviewedEntries } = loadAliasMap(DEPT);
  // prod 守卫（Codex stop-time / lessons #229）：reviewed 含未经人工复核的机器 auto 映射
  //   （note=auto:*，build_reviewed_zhuhai 拼装的草稿 auto 桶）不得当「已复核」写 prod——AI/机器 auto ≠ 人工复核。
  //   minSchoolHits 命中下限门禁只查数量、不查 reviewed 质量，故须独立守卫。放在 pg_dump 前避免无谓备份。
  if (opts.target === "prod" && opts.apply && autoEntries.length > 0) {
    throw new Error(
      `reviewed 别名表含 ${autoEntries.length} 条未经人工复核的机器 auto 映射（note=auto:*），拒绝 prod 迁移（lessons #229：机器 auto ≠ 人工复核）。\n` +
      `  请逐条人工核对真名：确认正确→改 note 去掉 auto: 前缀（标人工复核）；存疑→从 reviewed 移除（迁移时该脏名 campusSchoolId=null 不冒误配）。\n` +
      `  前 10 条（共 ${autoEntries.length}）：\n  ` + autoEntries.slice(0, 10).join("\n  ")
    );
  }
  console.log(`别名表条目 = ${aliasMap.size}（reviewed）| 未复核 auto = ${autoEntries.length} | 命中门禁下限 = ${MIN_SCHOOL_HITS}`);
  // noiseOnly 不变量①（早期·便宜）：声称全噪声 → reviewed 必须为空。非空说明有人工映射的真实校名，与 noiseOnly 矛盾。
  if (cfg.noiseOnly && aliasMap.size > 0) {
    throw new Error(
      `dept ${opts.deptId} 标了 noiseOnly=true，但 reviewed 别名表非空（${aliasMap.size} 条映射）→ 与「全噪声」矛盾。\n` +
      `  noiseOnly 校区应 reviewed 为空（仅 QS/ZW 等噪声进 discard）。请核对 campus-config.noiseOnly 或复核文件。`
    );
  }

  ensureProdBackup(opts);

  const idmap = new IdMapStore(opts.phase, opts.target, opts.deptId).load();
  const sk = idmap.loadFrom("01_org_campus");
  const campusId = sk.dept?.[String(DEPT)];
  const orgId = sk.org?.[cfg.orgCode];
  if (!campusId || !orgId) throw new Error("缺 Phase 1 idmap → 先跑 01_org_campus --apply");

  const legacy = await getLegacyConn();
  const sub = `SELECT student_id FROM student_student_dept WHERE dept_id=${DEPT} AND deleted=0`;
  const [rows] = await legacy.query<any[]>(
    `SELECT si.id, si.name, si.nickname, si.mobile, si.gender, si.day_of_birth, si.avatar,
            sd.grade, sd.classes, sd.parent_name, sd.parent_relation, sd.parent_profession,
            sd.parent_id_no, sd.parent_id_type, sd.area_id, sd.detail_address, sd.wechat_id,
            sd.nursery_school, sd.primary_school, sd.middle_school, sd.high_school
     FROM student_info si
     LEFT JOIN student_detail sd ON sd.student_id = si.id AND sd.deleted=0
     WHERE si.id IN (${sub}) AND si.deleted=0 ORDER BY si.id`);
  await legacy.end();
  console.log(`待迁学生 = ${rows.length}`);

  const prisma = getPrisma(opts);
  const stats = { created: 0, updated: 0, withSchool: 0, noSchoolMatch: 0, detail: 0 };
  try {
    // SchoolDict (city,name,level)→id（目标库）
    const dicts = await prisma.schoolDict.findMany({ where: { city: CITY }, select: { id: true, name: true, level: true } });
    const dictByKey = new Map(dicts.map((d) => [`${d.name}|${d.level}`, d.id]));

    // 强制校验：reviewed 别名表每条映射必须在 SchoolDict 命中，否则 fail-fast（防写错规范名被静默吞成 null）。
    // 判定走 lib/reviewed-alias.reviewedMissingInDict 单一真相源——与 migrate-campus/migrate-all 编排层
    // 写库前的「SchoolDict 就绪检查」（etl.checkSchoolDictReadiness）同一逻辑，本处为阶段内纵深防御。
    const missingEntries = reviewedMissingInDict(reviewedEntries, new Set(dictByKey.keys()));
    if (missingEntries.length > 0) {
      const fname = reviewedAliasFile(DEPT).split("/").pop();
      throw new Error(
        `reviewed 别名表 ${missingEntries.length}/${reviewedEntries.length} 条映射在 ${opts.target} SchoolDict 找不到，拒绝迁移（先修 ${fname} 或补字典）:\n  ` +
        missingEntries.map((e) => `${e.dirty} → ${e.name}(${e.level})`).join("\n  ")
      );
    }
    console.log(`✅ reviewed 别名表 ${reviewedEntries.length} 条映射全部命中目标库 SchoolDict`);

    await runInTx(prisma, opts, async (tx) => {
      const csCache = new Map<string, string>(); // dictId → campusSchoolId
      const ensureCampusSchool = async (dictId: string): Promise<string> => {
        if (csCache.has(dictId)) return csCache.get(dictId)!;
        const cs = await tx.campusSchool.upsert({
          where: { campusId_schoolDictId: { campusId, schoolDictId: dictId } },
          update: {}, create: { campusId, schoolDictId: dictId },
        });
        csCache.set(dictId, cs.id);
        return cs.id;
      };

      // noiseOnly 不变量②（源头·权威）：累积 noiseOnly 校区中【非噪声】的真实校名，循环后断言为空。
      const noiseOnlyRealNames = new Set<string>();

      for (const r of rows) {
        const oldId = String(r.id);
        const gender = Number(r.gender) === 1 ? 1 : Number(r.gender) === 2 ? 2 : null;
        const sData = {
          name: String(r.name), nickname: (r.nickname as string) || null,
          mobile: (r.mobile as string) || null, gender,
          birthday: r.day_of_birth ? new Date(r.day_of_birth) : null,
          avatar: (r.avatar as string) || null,
          campusId, organizationId: orgId, memberUserId: null as string | null,
        };

        let newId = idmap.get("student", oldId);
        if (!newId) {
          const dup = await tx.student.findFirst({
            where: { name: sData.name, mobile: sData.mobile, campusId, deletedAt: null }, select: { id: true },
          });
          if (dup) newId = dup.id;
        }
        let student;
        if (newId) { student = await tx.student.update({ where: { id: newId }, data: sData }); stats.updated++; }
        else { student = await tx.student.create({ data: sData }); stats.created++; }
        idmap.set("student", oldId, student.id);

        // 学校映射
        const { normalizedGrade, normalizedClassNo } = normalizeSchoolClass({ grade: r.grade, schoolClass: r.classes });
        const dirtySchool = pickSchool(normalizedGrade, r);
        // noiseOnly 不变量②：扫【全部】学段字段（非仅 pickSchool 选中的），与前置自证 ⑤ 同口径，防非选中字段漏检。
        if (cfg.noiseOnly) collectRealSchoolNamesFromRow(r, noiseOnlyRealNames);
        let campusSchoolId: string | null = null;
        if (dirtySchool) {
          const matched = aliasMap.get(norm(dirtySchool));
          if (matched) {
            const dictId = dictByKey.get(`${matched.name}|${matched.level}`);
            if (dictId) { campusSchoolId = await ensureCampusSchool(dictId); stats.withSchool++; }
            else stats.noSchoolMatch++;
          } else stats.noSchoolMatch++;
        }

        // StudentDetail upsert（studentId unique）
        await tx.studentDetail.upsert({
          where: { studentId: student.id },
          update: {
            grade: (r.grade as string) || null, schoolClass: (r.classes as string) || null,
            parentName: (r.parent_name as string) || null, parentRelation: (r.parent_relation as string) || null,
            parentProfession: (r.parent_profession as string) || null, parentIdNo: (r.parent_id_no as string) || null,
            parentIdType: (r.parent_id_type as string) || null, areaId: r.area_id ? String(r.area_id) : null,
            detailAddress: (r.detail_address as string) || null, wechatId: r.wechat_id ? String(r.wechat_id) : null,
            normalizedGrade, normalizedClassNo, campusSchoolId,
          },
          create: {
            studentId: student.id, grade: (r.grade as string) || null, schoolClass: (r.classes as string) || null,
            parentName: (r.parent_name as string) || null, parentRelation: (r.parent_relation as string) || null,
            parentProfession: (r.parent_profession as string) || null, parentIdNo: (r.parent_id_no as string) || null,
            parentIdType: (r.parent_id_type as string) || null, areaId: r.area_id ? String(r.area_id) : null,
            detailAddress: (r.detail_address as string) || null, wechatId: r.wechat_id ? String(r.wechat_id) : null,
            normalizedGrade, normalizedClassNo, campusSchoolId,
          },
        });
        stats.detail++;
      }

      // noiseOnly 不变量②断言：声称全噪声的校区，源头出现【任何】真实校名即矛盾 → fail-loud 回滚，
      //   防止「flag 误设到正常校区 / reviewed 退化」被 0 命中静默放行（Codex stop-time 校验缺口）。
      if (cfg.noiseOnly && noiseOnlyRealNames.size > 0) {
        throw new Error(
          `dept ${opts.deptId} 标了 noiseOnly=true（全噪声占位），但源头检出 ${noiseOnlyRealNames.size} 个真实校名 → 与「全噪声」不变量矛盾，事务已回滚。\n` +
          `  去掉 campus-config.noiseOnly，按常规 03b 复核 + dev 命中×0.9 标定 minSchoolHits 后再迁。\n` +
          `  前 10 个：${[...noiseOnlyRealNames].slice(0, 10).join(" / ")}`
        );
      }

      // 命中率退化门禁：学校命中低于基线 → 疑似 reviewed 别名表被削减/字典缺失，回滚不写库。
      // noiseOnly 校区跳过此门禁（其 0 命中已由上方不变量②自证为真实全噪声，而非退化）。
      if (!cfg.noiseOnly && stats.withSchool < MIN_SCHOOL_HITS) {
        throw new Error(`学校命中 ${stats.withSchool} < 基线 ${MIN_SCHOOL_HITS}（疑似别名表退化），事务已回滚`);
      }

      // 安全门禁：students 受 RLS → 切 ems_app + 本校区 org 上下文，断言迁入学生全部可见（orgId 写错→0→回滚）
      // 注意：dedup（同 name+mobile+campus 合并）会让多个旧 id 映射到同一 newId，故期望值取 distinct 目标 id 数。
      const migratedIds = Object.values(idmap.all("student"));
      const distinctTargets = new Set(migratedIds).size;
      await assertVisibleInTx(tx, orgId, async (vtx) => {
        const rs = await vtx.$queryRawUnsafe<{ n: number }[]>(
          `SELECT COUNT(*)::int n FROM students WHERE id = ANY($1) AND "campusId" = $2`, migratedIds, campusId);
        return [{ label: `迁入学生 RLS 视角可见且属${cfg.orgShortName}`, actual: rs[0].n, expected: distinctTargets }];
      });
    });

    console.log(`\n统计: 新建 ${stats.created} / 更新 ${stats.updated} | 详情 ${stats.detail} | 学校命中 ${stats.withSchool} / 未匹配 ${stats.noSchoolMatch}`);
    if (opts.apply) { idmap.save(); console.log(`\n✅ 已写入 ${opts.target} 并保存 idmap（${idmap.fileName()}）`); }
    else console.log(`\n🟢 dry-run 完成（已回滚）`);
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error("❌ 迁移失败:", e.message); process.exit(1); });
