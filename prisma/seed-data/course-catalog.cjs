// prisma/seed-data/course-catalog.cjs
// 课程目录种子数据（4 分类 + 2 课程 + 18 SKU + 48 期模板），与 prod 1:1。
//
// 单一真相源：dev seed.ts(tsx) 与 prod seed-prod.cjs(node) 共同 require 本文件。
// 金额一律「分」。语义固定 id → upsert 幂等，可读可编辑。
//
// 字段语义（详见 prisma/schema.prisma:CourseSku / CourseSkuPeriodTemplate）：
//   seasonality: seasonal=分季节(每期绑季节) rolling=不分季节(滚动开课)
//   price/priceB: 标准档/优惠档整 SKU 价（null=该档不可售）
//   isAnnualPlan: true=可享 scope=1 招新优惠（prod 仅 rolling-160 为 true）
//   renewalPolicyId: 绑定一条 type=3 续费政策 id（来自 discount-policies.cjs）
//   期模板 tuition/tuitionB: 该期标准档/优惠档学费；textbookPrice/textbookPriceB: 教材费(0=免,null=不适用)

const { reconcileId } = require("./reconcile.cjs");

// ── 课程分类（全局，无 orgId）──
const CATEGORIES = [
  { id: "seed-cat-en-drama",   name: "英文戏剧课程", parentId: null,                sort: 1 },
  { id: "seed-cat-en-regular", name: "常规课",       parentId: "seed-cat-en-drama", sort: 1 },
  { id: "seed-cat-cn-drama",   name: "中文戏剧课程", parentId: null,                sort: 2 },
  { id: "seed-cat-cn-regular", name: "常规课",       parentId: "seed-cat-cn-drama", sort: 1 },
];

// 期模板简写：[seqNo, allowedSeasons, periodHours, tuition, tuitionB, textbookPrice, textbookPriceB]（null=不适用）
function T(seqNo, allowedSeasons, periodHours, tuition, tuitionB, textbookPrice, textbookPriceB) {
  return { seqNo, allowedSeasons, periodHours, tuition, tuitionB, textbookPrice, textbookPriceB };
}

// ── 课程 + SKU + 期模板 ──（两门课均挂 英文戏剧课程 top，与 prod 一致）
const COURSES = [
  {
    id: "seed-course-rolling",
    name: "rolling新融合课程",
    categoryId: "seed-cat-en-drama",
    skus: [
      { id: "seed-sku-rolling-trial", name: "体验课", period: 1,   price: 14000,   priceB: 12000,   seasonality: "rolling", isAnnualPlan: false, sort: 0,  renewalPolicyId: null,
        templates: [T(1, "", 1, 14000, 12000, null, null)] },
      { id: "seed-sku-rolling-40",    name: "40课时", period: 40,  price: 409800,  priceB: 339800,  seasonality: "rolling", isAnnualPlan: false, sort: 5,  renewalPolicyId: null,
        templates: [T(1, "", 40, 389800, 319800, 20000, 20000)] },
      { id: "seed-sku-rolling-80",    name: "80课时", period: 80,  price: 819600,  priceB: 679600,  seasonality: "rolling", isAnnualPlan: false, sort: 8,  renewalPolicyId: null,
        templates: [T(1, "", 80, 779600, 639600, 40000, null)] },
      { id: "seed-sku-rolling-160",   name: "160课时", period: 160, price: 1580000, priceB: 1280000, seasonality: "rolling", isAnnualPlan: true,  sort: 10, renewalPolicyId: null,
        templates: [T(1, "", 160, 1500000, 1200000, 80000, 80000)] },
    ],
  },
  {
    id: "seed-course-seasonal",
    name: "multi-seasona春暑秋寒",
    categoryId: "seed-cat-en-drama",
    skus: [
      { id: "seed-sku-seasonal-trial", name: "体验课", period: 1, price: 14000, priceB: 12000, seasonality: "seasonal", isAnnualPlan: false, sort: 0, renewalPolicyId: null,
        templates: [T(1, "spring,summer,autumn,winter", 1, 14000, 12000, null, null)] },
      { id: "seed-sku-seasonal-30new", name: "30课时(仅限新人仅暑寒售卖)", period: 30, price: 209900, priceB: 209900, seasonality: "seasonal", isAnnualPlan: false, sort: 2, renewalPolicyId: null,
        templates: [T(1, "summer,winter", 30, 199900, 199900, 10000, 10000)] },
      { id: "seed-sku-seasonal-30", name: "30课时(春/暑/秋/寒)", period: 30, price: 409800, priceB: 319800, seasonality: "seasonal", isAnnualPlan: false, sort: 5, renewalPolicyId: null,
        templates: [T(1, "spring,summer,autumn,winter", 30, 399800, 309800, 10000, null)] },
      { id: "seed-sku-seasonal-60", name: "60课时(春/秋+暑/寒)", period: 60, price: 619700, priceB: 549600, seasonality: "seasonal", isAnnualPlan: false, sort: 10, renewalPolicyId: null,
        templates: [
          T(1, "spring,autumn", 30, 399800, 309800, 10000, 10000),
          T(2, "summer,winter", 30, 199900, 219800, 10000, 10000),
        ] },
      { id: "seed-sku-seasonal-60tw", name: "60课时(春/秋+春/秋一周两次课)", period: 60, price: 719800, priceB: 639600, seasonality: "seasonal", isAnnualPlan: false, sort: 15, renewalPolicyId: "seed-policy-renew-60",
        templates: [T(1, "spring,autumn", 60, 699800, 619600, 20000, 20000)] },
      { id: "seed-sku-seasonal-90a", name: "90课时(春+暑+秋)", period: 90, price: 929700, priceB: 810000, seasonality: "seasonal", isAnnualPlan: false, sort: 18, renewalPolicyId: "seed-policy-renew-90",
        templates: [
          T(1, "spring", 30, 349900, 309800, 10000, 10000),
          T(2, "summer", 30, 199900, 160400, 10000, 10000),
          T(3, "autumn", 30, 349900, 309800, 10000, 10000),
        ] },
      { id: "seed-sku-seasonal-90b", name: "90课时(秋+寒+春)", period: 90, price: 929700, priceB: 810000, seasonality: "seasonal", isAnnualPlan: false, sort: 20, renewalPolicyId: "seed-policy-renew-90",
        templates: [
          T(1, "autumn", 30, 349900, 309800, 10000, 10000),
          T(2, "winter", 30, 199900, 160400, 10000, 10000),
          T(3, "spring", 30, 349900, 309800, 10000, 10000),
        ] },
      { id: "seed-sku-seasonal-90c", name: "90课时(春/秋+暑/寒+春/秋)", period: 90, price: null, priceB: 850000, seasonality: "seasonal", isAnnualPlan: false, sort: 23, renewalPolicyId: null,
        templates: [
          T(1, "spring,autumn", 30, null, 309800, null, 10000),
          T(2, "summer,winter", 30, null, 200400, null, 10000),
          T(3, "spring,autumn", 30, null, 309800, null, 10000),
        ] },
      { id: "seed-sku-seasonal-120y", name: "120课时(一年)", period: 120, price: null, priceB: 990000, seasonality: "seasonal", isAnnualPlan: false, sort: 30, renewalPolicyId: "seed-policy-renew-120",
        templates: [
          T(1, "spring,autumn", 30, null, 309800, null, 10000),
          T(2, "summer,winter", 30, null, 165200, null, 10000),
          T(3, "spring,autumn", 30, null, 309800, null, 10000),
          T(4, "summer,winter", 30, null, 165200, null, 10000),
        ] },
      { id: "seed-sku-seasonal-120tw", name: "120课时(春/秋+春/秋一周两次课)", period: 120, price: 1439600, priceB: 1200000, seasonality: "seasonal", isAnnualPlan: false, sort: 35, renewalPolicyId: "seed-policy-renew-120",
        templates: [
          T(1, "spring,autumn", 60, 699800, 600000, 20000, 0),
          T(2, "spring,autumn", 60, 699800, 600000, 20000, 0),
        ] },
      { id: "seed-sku-seasonal-150", name: "150课时", period: 150, price: null, priceB: 1260000, seasonality: "seasonal", isAnnualPlan: false, sort: 40, renewalPolicyId: "seed-policy-renew-150",
        templates: [
          T(1, "spring,autumn", 30, null, 309800, null, 0),
          T(2, "summer,winter", 30, null, 165300, null, 0),
          T(3, "spring,autumn", 30, null, 309800, null, 0),
          T(4, "summer,winter", 30, null, 165300, null, 0),
          T(5, "spring,autumn", 30, null, 309800, null, 0),
        ] },
      { id: "seed-sku-seasonal-180", name: "180课时(两年)", period: 180, price: null, priceB: 1560000, seasonality: "seasonal", isAnnualPlan: false, sort: 45, renewalPolicyId: "seed-policy-renew-150",
        templates: [
          T(1, "spring,autumn", 30, null, 309800, null, 0),
          T(2, "summer,winter", 30, null, 160400, null, 0),
          T(3, "spring,autumn", 30, null, 309800, null, 0),
          T(4, "spring,autumn", 30, null, 309800, null, 0),
          T(5, "summer,winter", 30, null, 160400, null, 0),
          T(6, "spring,autumn", 30, null, 309800, null, 0),
        ] },
      { id: "seed-sku-seasonal-240", name: "240课时(两年)", period: 240, price: null, priceB: 1880000, seasonality: "seasonal", isAnnualPlan: false, sort: 50, renewalPolicyId: "seed-policy-renew-150",
        templates: [
          T(1, "spring,autumn", 30, null, 309800, null, 0),
          T(2, "summer,winter", 30, null, 160200, null, 0),
          T(3, "spring,autumn", 30, null, 309800, null, 0),
          T(4, "summer,winter", 30, null, 160200, null, 0),
          T(5, "spring,autumn", 30, null, 309800, null, 0),
          T(6, "summer,winter", 30, null, 160200, null, 0),
          T(7, "spring,autumn", 30, null, 309800, null, 0),
          T(8, "summer,winter", 30, null, 160200, null, 0),
        ] },
      { id: "seed-sku-seasonal-240tw", name: "240课时(一周两次课)", period: 240, price: 2700000, priceB: null, seasonality: "seasonal", isAnnualPlan: false, sort: 55, renewalPolicyId: null,
        templates: [
          T(1, "spring,autumn", 60, 675000, null, 0, null),
          T(2, "spring,autumn", 60, 675000, null, 0, null),
          T(3, "spring,autumn", 60, 675000, null, 0, null),
          T(4, "spring,autumn", 60, 675000, null, 0, null),
        ] },
    ],
  },
];

async function loadCourseCatalog(prisma) {
  // 1) 分类（先父后子：CATEGORIES 已按依赖排序）
  //    re-id 收敛自然键 name+parentId：先收敛父（parentId=null），其 cascade 把子分类 parentId
  //    + 课程 categoryId 一并迁移成 seed-cat-* id；再收敛子分类时 parentId 已是 seed-cat-* 可匹配。
  //    两个「常规课」靠 parentId 区分 en/cn，故自然键必须带 parentId。
  for (const c of CATEGORIES) {
    await reconcileId(prisma.courseCategory, { name: c.name, parentId: c.parentId }, c.id, `分类「${c.name}」`);
    const data = { name: c.name, parentId: c.parentId, sort: c.sort, status: 1 };
    await prisma.courseCategory.upsert({ where: { id: c.id }, update: data, create: { id: c.id, ...data } });
  }

  // 2) 课程 + SKU + 期模板
  let skuCount = 0;
  let tplCount = 0;
  for (const course of COURSES) {
    // 课程 re-id 收敛（自然键 name；其 cascade 迁移 SKU.courseId / classes.courseId / orderItems.courseId 等）
    await reconcileId(prisma.course, { name: course.name }, course.id, `课程「${course.name}」`);
    const courseData = { name: course.name, categoryId: course.categoryId, status: 1, sort: 0 };
    await prisma.course.upsert({ where: { id: course.id }, update: courseData, create: { id: course.id, ...courseData } });

    for (const s of course.skus) {
      // SKU re-id 收敛（自然键 courseId+name；courseId 已被上面课程收敛 cascade 成 seed-course-*）。
      // 其 cascade 迁移 course_sku_period_templates.skuId / order_items.skuId。
      await reconcileId(prisma.courseSku, { courseId: course.id, name: s.name }, s.id, `SKU「${course.name}/${s.name}」`);
      const skuData = {
        courseId: course.id,
        organizationId: null, // null = HQ 标准 SKU，全平台可见
        name: s.name,
        price: s.price,
        priceB: s.priceB,
        period: s.period,
        seasonality: s.seasonality,
        isAnnualPlan: s.isAnnualPlan,
        renewalDiscountPolicyId: s.renewalPolicyId,
        kind: "normal",
        sort: s.sort,
        status: 1,
      };
      await prisma.courseSku.upsert({ where: { id: s.id }, update: skuData, create: { id: s.id, ...skuData } });
      skuCount++;

      for (const t of s.templates) {
        const tplData = {
          allowedSeasons: t.allowedSeasons,
          periodHours: t.periodHours,
          tuition: t.tuition,
          tuitionB: t.tuitionB,
          textbookGoodsId: null, // prod 教材费全内联，无 Goods 引用
          textbookPrice: t.textbookPrice,
          textbookPriceB: t.textbookPriceB,
        };
        await prisma.courseSkuPeriodTemplate.upsert({
          where: { skuId_seqNo: { skuId: s.id, seqNo: t.seqNo } },
          update: tplData,
          create: { skuId: s.id, seqNo: t.seqNo, ...tplData },
        });
        tplCount++;
      }
    }
  }
  console.log(`  ✓ 课程目录: ${CATEGORIES.length} 分类 + ${COURSES.length} 课程 + ${skuCount} SKU + ${tplCount} 期模板`);
  return { categories: CATEGORIES.length, courses: COURSES.length, skus: skuCount, templates: tplCount };
}

module.exports = { loadCourseCatalog, CATEGORIES, COURSES };
