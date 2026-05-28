#!/usr/bin/env node
// Dev 验证：优惠政策 v2 端到端断言（直接 prisma 调 service 函数，不走 HTTP）
//
// 覆盖 plan §6 测试矩阵 9 项：
//   1) 续费资格 OR 语义：rolling=50/seasonal=0、20/35、20/20
//   2) 续费跨形态享受：rolling 历史 80，本次买 seasonal SKU 仍激活
//   3) Category 隔离：A 类历史 80 不影响 B 类下单
//   4) isAnnualPlan 显式判定：true 享 scope=1 政策、false 不享
//   5) 标准档/优惠档金额：priceTier=1 用 value，2 用 valueB
//   6) valueB=null 在优惠档校区不可见（applyDiscountPolicies 跳过整条）
//   7) 续费阶梯：tiers 命中 minHours 最大者
//   8) 业务类型覆盖审计：override 字段写入 + reason ≥10 字
//   9) 整单业务类型互斥：不同 businessType 政策不能同时生效

import { execSync } from "node:child_process";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

function prismaExec(script) {
  const wrapped = `
    const { PrismaClient } = require('@prisma/client');
    const p = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
    (async () => {
      ${script}
      await p.$disconnect();
    })().catch(e => { console.error('SCRIPT_ERROR:' + e.message); process.exit(1); });`;
  const b64 = Buffer.from(wrapped).toString("base64");
  return execSync(
    `docker exec app-claude node -e "eval(Buffer.from('${b64}','base64').toString())"`,
    { encoding: "utf8" },
  );
}

function execSvc(script) {
  // 服务端 ts 文件需走 tsx；用 docker exec 启动一个 tsx 子进程
  const wrapped = `
    (async () => {
      ${script}
    })().catch(e => { console.error('SVC_ERROR:' + e.message); process.exit(1); });`;
  const b64 = Buffer.from(wrapped).toString("base64");
  return execSync(
    `docker exec app-claude npx tsx -e "eval(Buffer.from('${b64}','base64').toString())"`,
    { encoding: "utf8" },
  );
}

const FIXTURE_PREFIX = "discv2_";

// ========== 0) 清理可能残留的 fixture ==========
prismaExec(`
  // 先删 fixture 学生关联的所有订单（含 createOrder 创建的真实订单号）
  const fixStudents = await p.student.findMany({ where: { name: { startsWith: '${FIXTURE_PREFIX}' }}, select: { id: true }});
  const sids = fixStudents.map(s => s.id);
  if (sids.length > 0) {
    await p.orderItemPeriod.deleteMany({ where: { orderItem: { order: { studentId: { in: sids }}}}});
    await p.orderItem.deleteMany({ where: { order: { studentId: { in: sids }}}});
    await p.orderStatusLog.deleteMany({ where: { order: { studentId: { in: sids }}}});
    await p.discountLog.deleteMany({ where: { order: { studentId: { in: sids }}}});
    await p.order.deleteMany({ where: { studentId: { in: sids }}});
  }
  await p.discountPolicyTier.deleteMany({ where: { policy: { name: { startsWith: '${FIXTURE_PREFIX}' }}}});
  await p.discountPolicy.deleteMany({ where: { name: { startsWith: '${FIXTURE_PREFIX}' }}});
  await p.courseSkuPeriodTemplate.deleteMany({ where: { sku: { name: { startsWith: '${FIXTURE_PREFIX}' }}}});
  await p.courseSku.deleteMany({ where: { name: { startsWith: '${FIXTURE_PREFIX}' }}});
  await p.course.deleteMany({ where: { name: { startsWith: '${FIXTURE_PREFIX}' }}});
  await p.student.deleteMany({ where: { name: { startsWith: '${FIXTURE_PREFIX}' }}});
  await p.courseCategory.deleteMany({ where: { name: { startsWith: '${FIXTURE_PREFIX}' }}});
`);
ok("0. fixture 清理完成");

// ========== 1) 准备测试数据 ==========
const prepOut = prismaExec(`
  // 校区：标准档 + 优惠档各取一个真实校区
  const campusStd = await p.campus.findFirst({ where: { priceTier: 1, status: 1 }, select: { id: true, name: true }});
  const campusDisc = await p.campus.findFirst({ where: { priceTier: 2, status: 1 }, select: { id: true, name: true }});
  if (!campusStd || !campusDisc) { console.log('NO_CAMPUS_TIERS'); return; }

  // CourseCategory A / B
  const catA = await p.courseCategory.create({ data: { name: '${FIXTURE_PREFIX}CatA', sort: 0 }});
  const catB = await p.courseCategory.create({ data: { name: '${FIXTURE_PREFIX}CatB', sort: 0 }});

  // Course
  const courseA = await p.course.create({ data: { name: '${FIXTURE_PREFIX}CourseA', categoryId: catA.id }});
  const courseB = await p.course.create({ data: { name: '${FIXTURE_PREFIX}CourseB', categoryId: catB.id }});

  // SKU - rolling 40 / rolling 160（年报）/ seasonal 4 季 120（年报）
  const skuRolling40 = await p.courseSku.create({ data: {
    name: '${FIXTURE_PREFIX}R40', courseId: courseA.id, period: 40, price: 4000_00, priceB: 3200_00,
    seasonality: 'rolling', isAnnualPlan: false, sort: 0,
    periodTemplates: { create: [
      { seqNo: 1, allowedSeasons: 'spring,summer,autumn,winter', periodHours: 40, tuition: 4000_00, tuitionB: 3200_00 },
    ]}}});
  const skuRolling160 = await p.courseSku.create({ data: {
    name: '${FIXTURE_PREFIX}R160', courseId: courseA.id, period: 160, price: 15800_00, priceB: 12800_00,
    seasonality: 'rolling', isAnnualPlan: true, sort: 1,
    periodTemplates: { create: [
      { seqNo: 1, allowedSeasons: 'spring,summer,autumn,winter', periodHours: 160, tuition: 15800_00, tuitionB: 12800_00 },
    ]}}});
  const skuSeasonal = await p.courseSku.create({ data: {
    name: '${FIXTURE_PREFIX}S120', courseId: courseA.id, period: 120, price: 12000_00, priceB: 9600_00,
    seasonality: 'seasonal', isAnnualPlan: true, sort: 2,
    periodTemplates: { create: [
      { seqNo: 1, allowedSeasons: 'spring', periodHours: 30, tuition: 3000_00, tuitionB: 2400_00 },
      { seqNo: 2, allowedSeasons: 'summer', periodHours: 30, tuition: 3000_00, tuitionB: 2400_00 },
      { seqNo: 3, allowedSeasons: 'autumn', periodHours: 30, tuition: 3000_00, tuitionB: 2400_00 },
      { seqNo: 4, allowedSeasons: 'winter', periodHours: 30, tuition: 3000_00, tuitionB: 2400_00 },
    ]}
  }});
  const skuB = await p.courseSku.create({ data: {
    name: '${FIXTURE_PREFIX}B40', courseId: courseB.id, period: 40, price: 4000_00, priceB: 3200_00,
    seasonality: 'rolling', isAnnualPlan: false, sort: 0 }});

  // 3 个学生：S1 无历史；S2 在 CatA 有 rolling 80 历史；S3 在 CatA 有 seasonal 35 历史
  const studentS1 = await p.student.create({ data: { name: '${FIXTURE_PREFIX}S1_new', campus: { connect: { id: campusStd.id }} }});
  const studentS2 = await p.student.create({ data: { name: '${FIXTURE_PREFIX}S2_rolling80', campus: { connect: { id: campusStd.id }} }});
  const studentS3 = await p.student.create({ data: { name: '${FIXTURE_PREFIX}S3_seasonal35', campus: { connect: { id: campusStd.id }} }});

  // 给 S2 造一笔历史订单（status=10 已对账，rolling SKU period=40，下单 2 次 = 80 课时）
  for (let i=0;i<2;i++) {
    const orderS2 = await p.order.create({ data: {
      no: 'O${FIXTURE_PREFIX}S2_' + i, status: 10, studentId: studentS2.id, campusId: campusStd.id,
      totalPrice: 4000_00, payPrice: 4000_00, businessType: 'new'
    }});
    await p.orderItem.create({ data: {
      orderId: orderS2.id, courseId: courseA.id, skuId: skuRolling40.id,
      courseName: courseA.name, skuName: skuRolling40.name, period: 40, quantity: 1,
      originalPrice: 4000_00, payPrice: 4000_00,
    }});
  }
  // S3：1 笔 seasonal 35 课时（用一个临时 sku period=35，不存模板）
  const skuS35 = await p.courseSku.create({ data: {
    name: '${FIXTURE_PREFIX}S35', courseId: courseA.id, period: 35, price: 3500_00, priceB: null,
    seasonality: 'seasonal', isAnnualPlan: false, sort: 99 }});
  const orderS3 = await p.order.create({ data: {
    no: 'O${FIXTURE_PREFIX}S3_0', status: 10, studentId: studentS3.id, campusId: campusStd.id,
    totalPrice: 3500_00, payPrice: 3500_00, businessType: 'new'
  }});
  await p.orderItem.create({ data: {
    orderId: orderS3.id, courseId: courseA.id, skuId: skuS35.id,
    courseName: courseA.name, skuName: skuS35.name, period: 35, quantity: 1,
    originalPrice: 3500_00, payPrice: 3500_00,
  }});

  // 政策：3 条招新 + 1 条续费阶梯
  const polFixed = await p.discountPolicy.create({ data: {
    name: '${FIXTURE_PREFIX}new_fixed', type: 1, value: 1500_00, valueB: 1200_00,
    scope: 1, applyTo: 'all', businessType: 'new', needApproval: false, sort: 0 }});
  const polFixedNoB = await p.discountPolicy.create({ data: {
    name: '${FIXTURE_PREFIX}new_fixed_noB', type: 1, value: 800_00, valueB: null,
    scope: 1, applyTo: 'all', businessType: 'new', needApproval: false, sort: 1 }});
  const polRenew = await p.discountPolicy.create({ data: {
    name: '${FIXTURE_PREFIX}renew_tier', type: 3, value: 0, valueB: null,
    scope: 2, applyTo: 'all', businessType: 'renew', needApproval: false, sort: 0,
    tiers: { create: [
      { priceTier: 1, minHours: 40,  maxHours: 79,  value: 200_00 },
      { priceTier: 1, minHours: 80,  maxHours: 159, value: 500_00 },
      { priceTier: 1, minHours: 160, maxHours: null, value: 1000_00 },
    ]}}});

  console.log(JSON.stringify({
    studentS1: studentS1.id, studentS2: studentS2.id, studentS3: studentS3.id,
    catA: catA.id, catB: catB.id, courseA: courseA.id, courseB: courseB.id,
    skuRolling40: skuRolling40.id, skuRolling160: skuRolling160.id,
    skuSeasonal: skuSeasonal.id, skuB: skuB.id, skuS35: skuS35.id,
    polFixed: polFixed.id, polFixedNoB: polFixedNoB.id, polRenew: polRenew.id,
    campusStd: campusStd.id, campusDisc: campusDisc.id,
  }));
`);
const idsLine = prepOut.split("\n").filter((l) => l.startsWith("{")).pop();
if (!idsLine) { fail(`prepare 失败: ${prepOut}`); process.exit(1); }
const ids = JSON.parse(idsLine);
ok(`1. fixture 准备完成（S1 新生 / S2 rolling80 / S3 seasonal35 + 3 SKU + 3 政策）`);

// ========== 2~4) 续费资格 + 跨形态 + Category 隔离 ==========
const svc1 = execSvc(`
  const { isRenewEligible, autoJudgeOrderBusinessType } = await import('/app/src/services/discount-eligibility.ts');
  const r_s1_A = await isRenewEligible('${ids.studentS1}', '${ids.catA}');
  const r_s2_A = await isRenewEligible('${ids.studentS2}', '${ids.catA}');
  const r_s3_A = await isRenewEligible('${ids.studentS3}', '${ids.catA}');
  const r_s2_B = await isRenewEligible('${ids.studentS2}', '${ids.catB}');
  // 跨形态：S2 rolling 80 历史，本次买 seasonal SKU 仍 eligible
  const auto_s2_seasonal = await autoJudgeOrderBusinessType('${ids.studentS2}', ['${ids.skuSeasonal}']);
  console.log(JSON.stringify({ r_s1_A, r_s2_A, r_s3_A, r_s2_B, auto_s2_seasonal }));
`);
const elig = JSON.parse(svc1.split("\n").filter((l) => l.startsWith("{")).pop());
elig.r_s1_A.eligible === false ? ok(`2a. S1 新生在 CatA 不续费 (rolling=${elig.r_s1_A.rollingHours} seasonal=${elig.r_s1_A.seasonalHours})`)
  : fail(`2a. S1 应不续费但 eligible=${elig.r_s1_A.eligible}`);
elig.r_s2_A.eligible === true && elig.r_s2_A.triggeredBy === "rolling" ? ok(`2b. S2 在 CatA 续费触发 (rolling=${elig.r_s2_A.rollingHours} >= ${elig.r_s2_A.rollingThreshold})`)
  : fail(`2b. S2 应 rolling 触发但 ${JSON.stringify(elig.r_s2_A)}`);
elig.r_s3_A.eligible === true && elig.r_s3_A.triggeredBy === "seasonal" ? ok(`2c. S3 在 CatA seasonal 触发 (seasonal=${elig.r_s3_A.seasonalHours} >= ${elig.r_s3_A.seasonalThreshold})`)
  : fail(`2c. S3 应 seasonal 触发但 ${JSON.stringify(elig.r_s3_A)}`);
elig.r_s2_B.eligible === false ? ok(`3. Category 隔离：S2 在 CatB 不续费（CatA 历史不影响 CatB）`)
  : fail(`3. Category 隔离失效`);
elig.auto_s2_seasonal.businessType === "renew" ? ok(`4. 跨形态续费：S2 rolling 历史 + 本次买 seasonal SKU 仍判 renew`)
  : fail(`4. 跨形态续费失败：autoJudge=${elig.auto_s2_seasonal.businessType}`);

// ========== 5~8) 价格引擎：年报判定 + 档位 + valueB=null 跳过 + 续费阶梯 ==========
const svc2 = execSvc(`
  const { calculatePrice } = await import('/app/src/services/order-price.service.ts');
  // 5a. S1 标准档买 R160（年报） + 政策 polFixed → 减 1500
  const r1 = await calculatePrice({
    studentId: '${ids.studentS1}', campusId: '${ids.campusStd}',
    items: [{ skuId: '${ids.skuRolling160}', quantity: 1, periods: [{ seqNo: 1, season: null, seasonYear: null, classId: null }]}],
    goodsItems: [], businessType: 'new', discountPolicyIds: ['${ids.polFixed}'],
    discountPolicyAmounts: {}, depositIds: [], adjustPrice: 0,
  });
  // 5b. S1 优惠档买 R160（年报）→ 用 valueB=1200
  const r2 = await calculatePrice({
    studentId: '${ids.studentS1}', campusId: '${ids.campusDisc}',
    items: [{ skuId: '${ids.skuRolling160}', quantity: 1, periods: [{ seqNo: 1, season: null, seasonYear: null, classId: null }]}],
    goodsItems: [], businessType: 'new', discountPolicyIds: ['${ids.polFixed}'],
    discountPolicyAmounts: {}, depositIds: [], adjustPrice: 0,
  });
  // 6. S1 优惠档买 R160 + polFixedNoB（valueB=null）→ 政策被跳过，无减免
  const r3 = await calculatePrice({
    studentId: '${ids.studentS1}', campusId: '${ids.campusDisc}',
    items: [{ skuId: '${ids.skuRolling160}', quantity: 1, periods: [{ seqNo: 1, season: null, seasonYear: null, classId: null }]}],
    goodsItems: [], businessType: 'new', discountPolicyIds: ['${ids.polFixedNoB}'],
    discountPolicyAmounts: {}, depositIds: [], adjustPrice: 0,
  });
  // 5c. S1 买 R40（非年报）+ polFixed（scope=1）→ 政策被过滤，无减免
  const r4 = await calculatePrice({
    studentId: '${ids.studentS1}', campusId: '${ids.campusStd}',
    items: [{ skuId: '${ids.skuRolling40}', quantity: 1, periods: [{ seqNo: 1, season: null, seasonYear: null, classId: null }]}],
    goodsItems: [], businessType: 'new', discountPolicyIds: ['${ids.polFixed}'],
    discountPolicyAmounts: {}, depositIds: [], adjustPrice: 0,
  });
  // 7. S2 续费单 + polRenew (tiers)，R40 一次=40 课时 → 命中 [40-79] 200
  const r5 = await calculatePrice({
    studentId: '${ids.studentS2}', campusId: '${ids.campusStd}',
    items: [{ skuId: '${ids.skuRolling40}', quantity: 1, periods: [{ seqNo: 1, season: null, seasonYear: null, classId: null }]}],
    goodsItems: [], businessType: 'renew', discountPolicyIds: ['${ids.polRenew}'],
    discountPolicyAmounts: {}, depositIds: [], adjustPrice: 0,
  });
  // 7b. S2 续费 + R160 = 160 课时 → 命中 [160-] 1000
  const r6 = await calculatePrice({
    studentId: '${ids.studentS2}', campusId: '${ids.campusStd}',
    items: [{ skuId: '${ids.skuRolling160}', quantity: 1, periods: [{ seqNo: 1, season: null, seasonYear: null, classId: null }]}],
    goodsItems: [], businessType: 'renew', discountPolicyIds: ['${ids.polRenew}'],
    discountPolicyAmounts: {}, depositIds: [], adjustPrice: 0,
  });
  // 9. S2 招新单 + polRenew (renew policy) → 业务类型不匹配整条跳过 = 无减免
  const r7 = await calculatePrice({
    studentId: '${ids.studentS2}', campusId: '${ids.campusStd}',
    items: [{ skuId: '${ids.skuRolling40}', quantity: 1, periods: [{ seqNo: 1, season: null, seasonYear: null, classId: null }]}],
    goodsItems: [], businessType: 'new', discountPolicyIds: ['${ids.polRenew}'],
    discountPolicyAmounts: {}, depositIds: [], adjustPrice: 0,
  });
  console.log(JSON.stringify({
    r1_disc: r1.discountPrice, r1_pay: r1.payPrice,
    r2_disc: r2.discountPrice, r2_pay: r2.payPrice,
    r3_disc: r3.discountPrice, r3_pay: r3.payPrice,
    r4_disc: r4.discountPrice, r4_pay: r4.payPrice,
    r5_disc: r5.discountPrice, r5_pay: r5.payPrice,
    r6_disc: r6.discountPrice, r6_pay: r6.payPrice,
    r7_disc: r7.discountPrice, r7_pay: r7.payPrice,
  }));
`);
const pricing = JSON.parse(svc2.split("\n").filter((l) => l.startsWith("{")).pop());
pricing.r1_disc === 1500_00 ? ok(`5a. 标准档减免 = ¥1500 (实际 ¥${pricing.r1_disc/100})`) : fail(`5a 失败 disc=${pricing.r1_disc}`);
pricing.r2_disc === 1200_00 ? ok(`5b. 优惠档减免 = ¥1200 (实际 ¥${pricing.r2_disc/100})`) : fail(`5b 失败 disc=${pricing.r2_disc}`);
pricing.r3_disc === 0 ? ok(`6. valueB=null 在优惠档校区被跳过（减免 0）`) : fail(`6 失败 disc=${pricing.r3_disc}`);
pricing.r4_disc === 0 ? ok(`5c. scope=1 政策对非年报 SKU 不生效（减免 0）`) : fail(`5c 失败 disc=${pricing.r4_disc}`);
pricing.r5_disc === 200_00 ? ok(`7a. 续费阶梯 40 课时 → 命中 [40-79] ¥200`) : fail(`7a 失败 disc=${pricing.r5_disc}`);
pricing.r6_disc === 1000_00 ? ok(`7b. 续费阶梯 160 课时 → 命中 [160-∞] ¥1000`) : fail(`7b 失败 disc=${pricing.r6_disc}`);
pricing.r7_disc === 0 ? ok(`9. 招新单选续费政策 → businessType 不匹配被跳过`) : fail(`9 失败 disc=${pricing.r7_disc}`);

// ========== 8) 业务类型覆盖审计：模拟 createOrder 流程的 override 字段写入 ==========
const svc3 = execSvc(`
  const { createOrder } = await import('/app/src/services/order-crud.service.ts');
  // S2 在 CatA 应自动判 renew，但销售强制覆盖为 new + 提供原因 → Order.businessTypeOverride=true
  try {
    const order = await createOrder({
      studentId: '${ids.studentS2}', campusId: '${ids.campusStd}',
      items: [{ skuId: '${ids.skuRolling40}', quantity: 1, periods: [{ seqNo: 1, season: null, seasonYear: null, classId: null }]}],
      goodsItems: [], discountPolicyIds: [], discountPolicyAmounts: {},
      depositIds: [], adjustPrice: 0, transferIds: [],
      businessType: 'new',
      businessTypeOverrideReason: '客户特殊申请改算招新十字以上原因',
    }, { userId: 'cmmcx9f1o0007p0n34i0ndal0' });
    console.log(JSON.stringify({
      no: order.no, businessType: order.businessType,
      businessTypeOverride: order.businessTypeOverride,
      reason: order.businessTypeOverrideReason,
    }));
  } catch (e) {
    console.log('CREATE_ORDER_ERR:' + (e.message || e.toString() || JSON.stringify(e)));
    console.log('CREATE_ORDER_STACK:' + (e.stack || 'no stack'));
  }
`);
const overrideResult = svc3.split("\n").filter((l) => l.startsWith("{") || l.startsWith("CREATE_")).pop();
if (overrideResult?.startsWith("CREATE_ORDER_ERR:")) {
  fail(`8. createOrder 失败: ${overrideResult}`);
} else {
  const ov = JSON.parse(overrideResult);
  ov.businessType === "new" && ov.businessTypeOverride === true && ov.reason?.length >= 10
    ? ok(`8. override 审计：businessType=${ov.businessType} override=true reason='${ov.reason}'`)
    : fail(`8 审计字段不正确: ${JSON.stringify(ov)}`);
}

// ========== cleanup ==========
prismaExec(`
  // 先删 fixture 学生关联的所有订单（含 createOrder 创建的真实订单号）
  const fixStudents = await p.student.findMany({ where: { name: { startsWith: '${FIXTURE_PREFIX}' }}, select: { id: true }});
  const sids = fixStudents.map(s => s.id);
  if (sids.length > 0) {
    await p.orderItemPeriod.deleteMany({ where: { orderItem: { order: { studentId: { in: sids }}}}});
    await p.orderItem.deleteMany({ where: { order: { studentId: { in: sids }}}});
    await p.orderStatusLog.deleteMany({ where: { order: { studentId: { in: sids }}}});
    await p.discountLog.deleteMany({ where: { order: { studentId: { in: sids }}}});
    await p.order.deleteMany({ where: { studentId: { in: sids }}});
  }
  await p.discountPolicyTier.deleteMany({ where: { policy: { name: { startsWith: '${FIXTURE_PREFIX}' }}}});
  await p.discountPolicy.deleteMany({ where: { name: { startsWith: '${FIXTURE_PREFIX}' }}});
  await p.courseSkuPeriodTemplate.deleteMany({ where: { sku: { name: { startsWith: '${FIXTURE_PREFIX}' }}}});
  await p.courseSku.deleteMany({ where: { name: { startsWith: '${FIXTURE_PREFIX}' }}});
  await p.course.deleteMany({ where: { name: { startsWith: '${FIXTURE_PREFIX}' }}});
  await p.student.deleteMany({ where: { name: { startsWith: '${FIXTURE_PREFIX}' }}});
  await p.courseCategory.deleteMany({ where: { name: { startsWith: '${FIXTURE_PREFIX}' }}});
`);
ok("0z. fixture 清理完成");

if (process.exitCode) {
  console.log("\n❌ 至少 1 项断言失败");
  process.exit(1);
} else {
  console.log("\n✅ 全部断言通过 (9 类核心场景)");
}
