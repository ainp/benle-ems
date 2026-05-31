// dev 验证：seedCatalog 内嵌 re-id 收敛（Codex stop-time review 第二项）。
// 在 dev 容器 /app 下跑：docker exec app-claude node /app/scripts/verify-reid-dev.cjs
// 用 DIRECT_URL(superuser) 绕 RLS。模拟 prod「随机 id 态」→ 跑 seedCatalog → 断言收敛 + cascade + 幂等 + 异常抛错。
const { PrismaClient } = require("@prisma/client");
const url = process.env.DIRECT_URL || process.env.DATABASE_URL;
const p = new PrismaClient({ datasources: { db: { url } } });
const { seedCatalog } = require("/app/prisma/seed-data/index.cjs");

let pass = 0, fail = 0;
const ok = (m) => { pass++; console.log("✅", m); };
const bad = (m) => { fail++; console.log("❌", m); };

async function main() {
  // 基线（先确保 dev 已 seed 过；若没有，先跑一次）
  await seedCatalog(p);
  const baseP = await p.discountPolicy.count();
  const baseC = await p.course.count();
  const baseS = await p.courseSku.count();
  const baseCat = await p.courseCategory.count();
  const baseTpl = await p.courseSkuPeriodTemplate.count();
  console.log(`基线: 政策${baseP} 课程${baseC} SKU${baseS} 分类${baseCat} 期模板${baseTpl}`);

  // 1) setup：把代表性 seed 行 id 改成 fake（模拟 prod 手工建随机 id 态），覆盖 政策/课程/子分类
  await p.discountPolicy.update({ where: { id: "seed-policy-renew-60" }, data: { id: "fake-pol-1" } });
  await p.course.update({ where: { id: "seed-course-seasonal" }, data: { id: "fake-course-1" } });
  await p.courseCategory.update({ where: { id: "seed-cat-en-regular" }, data: { id: "fake-cat-1" } });

  // setup 后 cascade 应已把子引用迁到 fake
  const skuMid = await p.courseSku.findUnique({ where: { id: "seed-sku-seasonal-60tw" }, select: { renewalDiscountPolicyId: true, courseId: true } });
  skuMid && skuMid.renewalDiscountPolicyId === "fake-pol-1" ? ok("setup cascade: sku.renewal → fake-pol-1") : bad("setup cascade renewal 异常 " + JSON.stringify(skuMid));
  skuMid && skuMid.courseId === "fake-course-1" ? ok("setup cascade: sku.courseId → fake-course-1") : bad("setup cascade courseId 异常 " + JSON.stringify(skuMid));
  // 期模板 skuId 仍指向未改的 sku（SKU 自身 id 没变），用它验证 SKU re-id 时的 cascade（见后）
  const tplBefore = await p.courseSkuPeriodTemplate.count({ where: { skuId: "seed-sku-seasonal-60tw" } });

  // 2) run seedCatalog（应把 fake 收敛回 seed-*）
  await seedCatalog(p);

  // 3) 断言收敛：fake 行消失，seed-* 行回归
  const fakePol = await p.discountPolicy.findUnique({ where: { id: "fake-pol-1" }, select: { id: true } });
  const seedPol = await p.discountPolicy.findUnique({ where: { id: "seed-policy-renew-60" }, select: { id: true } });
  (!fakePol && seedPol) ? ok("re-id 收敛 政策: fake-pol-1 → seed-policy-renew-60") : bad(`政策收敛失败 fake=${!!fakePol} seed=${!!seedPol}`);
  const fakeCourse = await p.course.findUnique({ where: { id: "fake-course-1" }, select: { id: true } });
  const seedCourse = await p.course.findUnique({ where: { id: "seed-course-seasonal" }, select: { id: true } });
  (!fakeCourse && seedCourse) ? ok("re-id 收敛 课程: fake-course-1 → seed-course-seasonal") : bad(`课程收敛失败 fake=${!!fakeCourse} seed=${!!seedCourse}`);
  const fakeCat = await p.courseCategory.findUnique({ where: { id: "fake-cat-1" }, select: { id: true } });
  const seedCat = await p.courseCategory.findUnique({ where: { id: "seed-cat-en-regular" }, select: { id: true } });
  (!fakeCat && seedCat) ? ok("re-id 收敛 子分类: fake-cat-1 → seed-cat-en-regular") : bad(`分类收敛失败 fake=${!!fakeCat} seed=${!!seedCat}`);

  // 子引用回归（cascade 双向都对）
  const skuAfter = await p.courseSku.findUnique({ where: { id: "seed-sku-seasonal-60tw" }, select: { renewalDiscountPolicyId: true, courseId: true } });
  skuAfter.renewalDiscountPolicyId === "seed-policy-renew-60" ? ok("收敛后 sku.renewal 回 seed-policy-renew-60") : bad("sku.renewal 未回归 " + skuAfter.renewalDiscountPolicyId);
  skuAfter.courseId === "seed-course-seasonal" ? ok("收敛后 sku.courseId 回 seed-course-seasonal") : bad("sku.courseId 未回归 " + skuAfter.courseId);
  const tplAfter = await p.courseSkuPeriodTemplate.count({ where: { skuId: "seed-sku-seasonal-60tw" } });
  tplAfter === tplBefore ? ok(`期模板数稳定 ${tplAfter}（无残留/丢失）`) : bad(`期模板数变化 ${tplBefore}→${tplAfter}`);

  // 4) 总数不翻倍（核心：升级不重复）
  const aP = await p.discountPolicy.count(), aC = await p.course.count(), aS = await p.courseSku.count(), aCat = await p.courseCategory.count();
  aP === baseP ? ok(`政策总数不变 ${aP}`) : bad(`政策总数变化 ${baseP}→${aP}`);
  aC === baseC ? ok(`课程总数不变 ${aC}`) : bad(`课程总数变化 ${baseC}→${aC}`);
  aS === baseS ? ok(`SKU 总数不变 ${aS}`) : bad(`SKU 总数变化 ${baseS}→${aS}`);
  aCat === baseCat ? ok(`分类总数不变 ${aCat}`) : bad(`分类总数变化 ${baseCat}→${aCat}`);

  // 5) 幂等复跑
  await seedCatalog(p);
  const rP = await p.discountPolicy.count();
  rP === baseP ? ok(`幂等复跑政策总数仍 ${rP}`) : bad(`幂等复跑后变化 ${rP}`);

  // 6) 异常重复态：目标 seed id 存在 + 另有 fake 行同自然键 → reconcile 抛错（不静默 merge）
  await p.discountPolicy.create({ data: { id: "fake-dup-ceo", name: "总经理优惠", businessType: "new", type: 1, value: 150000, valueB: 150000, scope: 1, applyTo: "tuition", needApproval: true, approverType: 1, sort: 99, status: 1 } });
  let threw = false, msg = "";
  try { await seedCatalog(p); } catch (e) { threw = /reconcile/.test(e.message); msg = e.message.split("\n")[0]; }
  threw ? ok("异常重复态正确抛错（不静默 merge）") : bad("异常重复态未抛错");
  if (threw) console.log("   ↳", msg);
  // 清理 fake-dup + 复原 dev
  await p.discountPolicy.delete({ where: { id: "fake-dup-ceo" } }).catch(() => {});
  await seedCatalog(p);
  const finalP = await p.discountPolicy.count();
  finalP === baseP ? ok(`清理后 dev 干净 政策${finalP}`) : bad(`清理后异常 ${finalP}`);

  console.log(`\n结果: ${pass}/${pass + fail} 通过`);
  process.exitCode = fail ? 1 : 0;
}
main().catch((e) => { console.error("FATAL:", e.message); process.exitCode = 1; }).finally(() => p.$disconnect());
