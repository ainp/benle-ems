/**
 * school-noise - 「全噪声占位」判定单一真相源（noiseOnly 校区不变量自证）
 *
 * 背景：极少数加盟校区旧库学生校名 100% 是 QS/ZW 等噪声占位码、零真实校名 → 学校命中必然=0。
 *   campus-config.noiseOnly=true 让此类校区跳过 minSchoolHits 退化门禁（0 命中是真实值非退化）。
 *   但「全噪声」是个【不变量】，必须自证——否则 flag 误设到正常校区/reviewed 退化会被 0 命中静默放行。
 *
 * 本模块集中噪声码定义 + 字段清单 + 旧库自证查询，供三处共用（单一真相源，避免 NOISE/字段/SQL 口径在多文件漂移）：
 *   ⑤a migrate-campus（单 dept）prod 前置守卫：写任何阶段【前】查旧库自证（防 03_students 事务内才抛 → 01/02 半迁移）。
 *   ⑤b migrate-all（批量）prod 前置守卫：写【第一个】dept 前对全部 noiseOnly dept 统一自证（防写完前面校区才失败）。
 *   ②  03_students 事务内不变量：用 collectRealSchoolNamesFromRow 扫【实际迁移 rows】全字段，dev 兜底 + 防御纵深。
 * findRealSchoolNamesForDept 的取数口径与 03_students 主查询【完全一致】（见该函数注释），与 ② 同源同字段不分叉。
 */

const norm = (s: string) => s.trim().replace(/\s+/g, "");

/** 旧库「无真实校名」噪声占位码全集（QS/ZW 系列 + 常见空值占位）。noiseOnly 校区源头校名须【全部】落此集合。 */
export const NOISE_TOKENS = new Set([
  "QS", "QS2", "QS3", "ZW", "ZW2", "WU", "WJ", "无", "暂无", "没有", "无无", "-", "--", "/",
]);

/** 单个校名是否为噪声占位码（norm 后精确匹配 NOISE_TOKENS）。 */
export const isNoiseToken = (s: string): boolean => NOISE_TOKENS.has(norm(s));

/**
 * 旧库 student_detail 的全部学校名字段（4 个学段）。noiseOnly 自证须覆盖【全部】字段、非仅 pickSchool 选中的那个——
 * 否则非选中字段里残留的真实校名会漏检。前置自证 ⑤ 与 03_students 事务内不变量 ② 共用此清单（避免漂移）。
 */
export const SCHOOL_NAME_COLUMNS = ["nursery_school", "primary_school", "middle_school", "high_school"] as const;

/** 从一行 student_detail 收集【全部学段字段】中的非噪声真实校名（去重写入 sink）。供 03_students 事务内逐行调用。 */
export function collectRealSchoolNamesFromRow(row: Record<string, unknown>, sink: Set<string>): void {
  for (const col of SCHOOL_NAME_COLUMNS) {
    const v = row[col] == null ? "" : String(row[col]).trim();
    if (v && !isNoiseToken(v)) sink.add(v);
  }
}

/** 最小 legacy 连接接口（mysql2 query），避免引入重类型依赖。 */
interface LegacyQueryable {
  query<T = any>(sql: string): Promise<[T, unknown]>;
}

/**
 * 查旧库该 dept 全部非空学校名（4 个学段字段去重），返回其中【非噪声】的真实校名（去重）。
 * 返回空数组 = 该校区源头确为「全噪声」，noiseOnly 自证通过；非空 = 检出真实校名、不变量被破坏。
 *
 * ⚠️ 取数口径必须与 03_students 实际迁移源【完全一致】（同学生集 + 同软删过滤），否则自证查的学生集
 *    ≠ 实际迁的学生集：漏检真实校名 → prod 半迁移风险回归；多检（如已删学生/已删详情）→ 误拒合法全噪声校区。
 *    对齐项：① FROM student_info si + si.deleted=0（学生级软删）② LEFT JOIN student_detail sd ON … AND sd.deleted=0
 *    （详情级软删）③ si.id IN (student_student_dept WHERE dept_id AND deleted=0)。改 03_students 主查询时须同步此处。
 */
export async function findRealSchoolNamesForDept(
  legacy: LegacyQueryable,
  deptId: number,
): Promise<string[]> {
  const sub = `SELECT student_id FROM student_student_dept WHERE dept_id=${deptId} AND deleted=0`;
  const real = new Set<string>();
  for (const col of SCHOOL_NAME_COLUMNS) {
    const [rows] = await legacy.query<any[]>(
      `SELECT DISTINCT TRIM(sd.${col}) nm ` +
        `FROM student_info si LEFT JOIN student_detail sd ON sd.student_id = si.id AND sd.deleted=0 ` +
        `WHERE si.id IN (${sub}) AND si.deleted=0 AND sd.${col} IS NOT NULL AND TRIM(sd.${col})<>''`,
    );
    for (const r of rows) {
      const nm = r?.nm == null ? "" : String(r.nm);
      if (nm && !isNoiseToken(nm)) real.add(nm);
    }
  }
  return [...real];
}
