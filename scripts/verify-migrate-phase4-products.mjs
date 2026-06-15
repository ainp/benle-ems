/**
 * verify-migrate-phase4-products - Phase 4 产品验证
 *   node scripts/verify-migrate-phase4-products.mjs [--prod]
 */
import { config } from "dotenv";
config({ path: ".env.development.local" });
import { PrismaClient } from "@prisma/client";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const isProd = process.argv.includes("--prod");
const target = isProd ? "prod" : "dev";
const url = isProd ? process.env.PROD_DIRECT_URL : (process.env.DIRECT_URL ?? process.env.DATABASE_URL);
if (!url) { console.error(isProd ? "缺 PROD_DIRECT_URL" : "缺 DIRECT_URL"); process.exit(1); }
const prisma = new PrismaClient({ datasourceUrl: url });

const f = join(process.cwd(), "scripts/migrate-legacy/_idmap", `06_products.${target}.json`);
if (!existsSync(f)) { console.error(`缺 idmap ${f}`); process.exit(1); }
const m = JSON.parse(readFileSync(f, "utf8"));
const catIds = Object.values(m.category || {});
// 课程聚合后：用 courseGroup(去重的逻辑课程)而非 spu(多 spu 指向同 courseId)
const courseIds = [...new Set(Object.values(m.courseGroup || {}))];
const skuIds = Object.values(m.sku || {}), goodsIds = Object.values(m.goodsSpu || {});
const MIN_CAT = 12, MIN_COURSE = 28, MIN_SKU = 330; // 84 spu 聚合成 ~34 逻辑课程

let pass = 0, fail = 0;
const check = (l, c, d = "") => { if (c) { pass++; console.log(`  ✅ ${l}`); } else { fail++; console.log(`  ❌ ${l}  ${d}`); } };

async function main() {
  console.log(`\n===== Phase 4 产品验证（${target.toUpperCase()}）cat ${catIds.length}/course ${courseIds.length}/sku ${skuIds.length}/goods ${goodsIds.length} =====`);
  check(`CourseCategory ≥ ${MIN_CAT}`, catIds.length >= MIN_CAT, `${catIds.length}`);
  check(`Course ≥ ${MIN_COURSE}（防退化）`, courseIds.length >= MIN_COURSE, `${courseIds.length}`);
  check(`CourseSku ≥ ${MIN_SKU}（防退化）`, skuIds.length >= MIN_SKU, `${skuIds.length}`);

  const courses = await prisma.course.findMany({ where: { id: { in: courseIds } }, select: { id: true, categoryId: true } });
  check("Course 全部存在", courses.length === courseIds.length, `${courses.length}/${courseIds.length}`);
  const catSet = new Set(catIds);
  check("Course 全关联有效 CourseCategory", courses.every((c) => catSet.has(c.categoryId)), `异常 ${courses.filter((c) => !catSet.has(c.categoryId)).length}`);

  const skus = await prisma.courseSku.findMany({ where: { id: { in: skuIds } }, select: { id: true, courseId: true, organizationId: true, seasonality: true, period: true, price: true, priceB: true } });
  check("CourseSku 全部存在", skus.length === skuIds.length, `${skus.length}/${skuIds.length}`);
  check("CourseSku 全 organizationId=null（总部标准）", skus.every((s) => s.organizationId === null));
  const courseSet = new Set(courseIds);
  check("CourseSku 全关联有效 Course", skus.every((s) => courseSet.has(s.courseId)));

  // 价格门禁（防退化 + 识破 0 元伪装）：双档价全 > 0，否则斗门珠峰 priceTier=2 无法正常定价
  check("CourseSku price(标准档) 全 > 0", skus.every((s) => s.price > 0), `异常 ${skus.filter((s) => !(s.price > 0)).length}`);
  check("CourseSku priceB(优惠档) 全 > 0", skus.every((s) => s.priceB > 0), `异常 ${skus.filter((s) => !(s.priceB > 0)).length}`);

  // 每个 CourseSku 有 1 期模板 + 期模板双档学费 > 0
  const tmplN = await prisma.courseSkuPeriodTemplate.count({ where: { skuId: { in: skuIds }, seqNo: 1 } });
  check("每 CourseSku 有 seqNo=1 期模板", tmplN === skuIds.length, `${tmplN}/${skuIds.length}`);
  // ⚠️ 显式列 null：SQL 三值逻辑 NULL<=0=UNKNOWN，单 lte:0 漏 NULL（lessons #155）
  const tmplBad = await prisma.courseSkuPeriodTemplate.count({ where: { skuId: { in: skuIds }, OR: [{ tuition: null }, { tuitionB: null }, { tuition: { lte: 0 } }, { tuitionB: { lte: 0 } }] } });
  check("期模板 tuition/tuitionB 全 > 0（含 NULL 检测）", tmplBad === 0, `异常 ${tmplBad}`);

  // 斗门珠峰校区档位（优惠档），与 priceB 配套
  const campus = await prisma.campus.findFirst({ where: { name: "斗门珠峰校区" }, select: { priceTier: true } });
  check("斗门珠峰 priceTier=2（优惠档，与 priceB 配套）", campus?.priceTier === 2, `priceTier=${campus?.priceTier}`);

  // 聚合验证：笛卡尔展开已坍缩 + seasonality 修正
  // 【历史】前缀：catalog 双存改造（2026-06-02 / b0b0bdf）后迁移 catalog 课程名加「【历史】」前缀（06_products.ts:286，与 seed-* 活跃目录区分），用 endsWith 兼容
  const yingwen = await prisma.course.findMany({ where: { id: { in: courseIds }, name: { endsWith: "英文戏剧课程" } } });
  check("英文戏剧课程坍缩为 1 门（去年季笛卡尔展开）", yingwen.length === 1, `${yingwen.length} 门`);
  const rollingN = skus.filter((s) => s.seasonality === "rolling").length;
  check("存在 rolling SKU（_Y 全年课判定修正生效）", rollingN > 0, `rolling=${rollingN}`);

  const seasonality = {};
  for (const s of skus) seasonality[s.seasonality] = (seasonality[s.seasonality] || 0) + 1;
  console.log(`  seasonality 分布:`, JSON.stringify(seasonality));
  const periodOk = skus.filter((s) => s.period > 0).length;
  console.log(`  有课时数 SKU: ${periodOk}/${skus.length}`);

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  await prisma.$disconnect();
  process.exit(fail > 0 ? 1 : 0);
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
