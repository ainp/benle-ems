/**
 * reviewed-alias.ts — 人工复核学校别名表的【路径约定 + 解析 + auto 计数 + 字典命中判定】单一真相源。
 *
 * 为什么独立成文件：路径后缀规则（114 无后缀 / 其余 .d<dept>）、CSV 解析、auto 计数、
 *   「reviewed 映射是否命中目标库 SchoolDict」判定此前散落在 03_students.loadAliasMap、
 *   03_students 阶段内 dict 校验、migrate-campus/migrate-all 的 prod 前置守卫多处，极易漂移。
 *   集中于此（纯函数，无 DB/无 I/O 副作用除 readFileSync），供三方共用：
 *     · 03_students     —— 真正读表迁移 + 阶段内 dict 校验（纵深防御）
 *     · migrate-campus  —— 单 dept prod 前置守卫（写库前 dict 就绪检查）
 *     · migrate-all     —— 多 dept 批量 prod 前置守卫（写库前 dict 就绪检查）
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** reviewed 表一行：脏名 → 规范学校名 + 学段，note 第 4 列（含 "auto:" = 未复核机器映射）。 */
export interface ReviewedEntry {
  dirty: string;
  name: string;
  level: string;
  note: string;
}

/**
 * 复核别名表绝对路径（dept 隔离，与 etl.ts IdMapStore.deptSuffix 同约定）：
 *   114（珠峰，首迁模板）沿用无后缀历史文件名 school_alias_reviewed.csv；其余校区加 .d<dept> 后缀。
 */
export function reviewedAliasFile(deptId: number): string {
  const suffix = deptId === 114 ? "" : `.d${deptId}`;
  return join(process.cwd(), "scripts/migrate-legacy", `school_alias_reviewed${suffix}.csv`);
}

/**
 * 解析 reviewed 别名表为结构化条目（跳过注释 # 行与表头 dirty,；过滤 dirty/name/level 任一为空的残行）。
 * 单一解析口径：03_students.loadAliasMap、auto 计数、dict 命中判定全部由此派生，杜绝多处 split 漂移。
 * 调用方须先确认文件存在（本函数 readFileSync，缺文件会抛 ENOENT）。
 */
export function loadReviewedEntries(file: string): ReviewedEntry[] {
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => l && !l.startsWith("#") && !l.startsWith("dirty,"))
    .map((line) => {
      const p = line.split(",");
      return { dirty: (p[0] ?? "").trim(), name: (p[1] ?? "").trim(), level: (p[2] ?? "").trim(), note: (p[3] ?? "").trim() };
    })
    .filter((e) => e.dirty && e.name && e.level);
}

/**
 * 统计 reviewed 表中【未经人工复核的机器 auto 映射】条数（note 含 "auto:"，lessons #229）。
 * 调用方须先确认文件存在（loadReviewedEntries readFileSync，缺文件会抛 ENOENT）。
 */
export function countUnreviewedAutoAliases(file: string): number {
  return loadReviewedEntries(file).filter((e) => e.note.includes("auto:")).length;
}

/**
 * 纯判定：reviewed 条目中「(name|level) 不在目标库 SchoolDict 键集」者 = 命中失败条目。
 * dictKeys 形如 `${name}|${level}`（由调用方从 schoolDict.findMany 结果构造）。
 * 与 03_students 阶段内 `dictByKey.has(...)` 完全同义，抽出供前置守卫提前判定。
 */
export function reviewedMissingInDict(entries: ReviewedEntry[], dictKeys: Set<string>): ReviewedEntry[] {
  return entries.filter((e) => !dictKeys.has(`${e.name}|${e.level}`));
}
