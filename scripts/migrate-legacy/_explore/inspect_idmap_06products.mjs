// 只读诊断：统计 06_products.prod.json idmap 的 course 映射结构
// 回答「06j 为何只认出 4 门迁入课程」——看 spu/courseGroup 实际持久化了多少 distinct courseId
import { readFileSync, writeFileSync } from "node:fs";

const target = process.argv[2] || "prod";
const path = `scripts/migrate-legacy/_idmap/06_products.${target}.json`;
const m = JSON.parse(readFileSync(path, "utf8"));

const keys = Object.keys(m);
console.log(`idmap 文件: ${path}`);
console.log(`顶层 key: ${keys.join(", ")}`);

const spu = m.spu ?? {};
const grp = m.courseGroup ?? {};
const sku = m.sku ?? {};

const spuVals = Object.values(spu);
const grpVals = Object.values(grp);
const merged = new Set([...spuVals, ...grpVals]);

console.log(`\nspu:         key=${Object.keys(spu).length}  distinctCourseId=${new Set(spuVals).size}`);
console.log(`courseGroup: key=${Object.keys(grp).length}  distinctCourseId=${new Set(grpVals).size}`);
console.log(`sku:         key=${Object.keys(sku).length}`);
console.log(`\n合并 distinct courseId (spu ∪ courseGroup) = ${merged.size} 个  ← 这就是 06j 的 migratedCourseIds`);

// 写出 courseId 列表供 SQL 对比
writeFileSync("/tmp/migrated_course_ids.txt", [...merged].join("\n") + "\n");
console.log(`\ncourseId 已写 /tmp/migrated_course_ids.txt（${merged.size} 行）`);
console.log(`\ncourseGroup keys 示例:`);
for (const k of Object.keys(grp).slice(0, 50)) console.log(`   ${k} -> ${grp[k]}`);
