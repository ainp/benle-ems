/**
 * reviewed-alias.ts — 人工复核学校别名表的【路径约定 + auto 计数】单一真相源。
 *
 * 为什么独立成文件：路径后缀规则（114 无后缀 / 其余 .d<dept>）此前散落在
 *   03_students.loadAliasMap 与 migrate-campus 的 prod 前置守卫两处，极易漂移；
 *   未复核 auto 映射的计数逻辑同样重复。集中于此，供三方共用：
 *     · 03_students     —— 真正读表迁移
 *     · migrate-campus  —— 单 dept prod 前置守卫
 *     · migrate-all     —— 多 dept 批量 prod 前置守卫
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * 复核别名表绝对路径（dept 隔离，与 etl.ts IdMapStore.deptSuffix 同约定）：
 *   114（珠峰，首迁模板）沿用无后缀历史文件名 school_alias_reviewed.csv；其余校区加 .d<dept> 后缀。
 */
export function reviewedAliasFile(deptId: number): string {
  const suffix = deptId === 114 ? "" : `.d${deptId}`;
  return join(process.cwd(), "scripts/migrate-legacy", `school_alias_reviewed${suffix}.csv`);
}

/**
 * 统计 reviewed 表中【未经人工复核的机器 auto 映射】条数（第 4 列 note 含 "auto:"，lessons #229）。
 * 调用方须先确认文件存在（本函数 readFileSync，缺文件会抛 ENOENT）。
 */
export function countUnreviewedAutoAliases(file: string): number {
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => l && !l.startsWith("#") && !l.startsWith("dirty,") && (l.split(",")[3] ?? "").includes("auto:"))
    .length;
}
