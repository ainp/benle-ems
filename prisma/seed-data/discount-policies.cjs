// prisma/seed-data/discount-policies.cjs
// 优惠政策种子数据（招新 7 条 + 续费 4 条），与 prod 1:1。
//
// 单一真相源：dev seed.ts(tsx) 与 prod seed-prod.cjs(node) 共同 require 本文件。
// 金额一律「分」。语义固定 id → upsert 幂等，可读可编辑。
//
// 字段语义（详见 prisma/schema.prisma:DiscountPolicy）：
//   type: 1=固定减免 2=特殊定价 3=续费优惠
//   value: 标准档(priceTier=1)金额；valueB: 优惠档(priceTier=2)金额，null=优惠档不可用
//   scope: 1=仅招新(按 sku.isAnnualPlan) 2=仅续费(按 sku.renewalDiscountPolicyId)
//   applyTo: tuition=作用学费 textbook=作用教材 all=学费+教材
//   businessType: new=招新 renew=续费（与 Order.businessType 1:1）
//
// ⚠️ 续费政策 id 被 course-catalog.cjs 的 SKU.renewalDiscountPolicyId 引用（FK Restrict）：
//   修改续费政策 id 时务必同步 course-catalog.cjs。

const { reconcileId } = require("./reconcile.cjs");

/** 招新政策（businessType=new, scope=1, needApproval=true, approverType=1=campus_admin） */
const NEW_POLICIES = [
  { id: "seed-policy-new-ceo",       name: "总经理优惠",      type: 1, applyTo: "tuition", value: 150000, valueB: 150000, sort: 1 },
  { id: "seed-policy-new-teacher",   name: "教师子女",        type: 1, applyTo: "tuition", value: 100000, valueB: 100000, sort: 2 },
  { id: "seed-policy-new-keyclient", name: "大客户/企业优惠", type: 1, applyTo: "tuition", value: 80000,  valueB: 80000,  sort: 3 },
  { id: "seed-policy-new-pr",        name: "公关优惠",        type: 1, applyTo: "tuition", value: 60000,  valueB: 60000,  sort: 4 },
  { id: "seed-policy-new-staff",     name: "员工子女",        type: 2, applyTo: "tuition", value: 80000,  valueB: 80000,  sort: 5 }, // 特殊定价(单季价)
  { id: "seed-policy-new-second",    name: "二胎子女",        type: 1, applyTo: "all",     value: 80000,  valueB: 80000,  sort: 6 }, // 学费+教材都减
  { id: "seed-policy-new-special",   name: "特殊类别",        type: 1, applyTo: "tuition", value: 0,      valueB: 0,      sort: 7 },
];

/** 续费政策（businessType=renew, type=3, scope=2, applyTo=tuition, needApproval=false=免审批） */
const RENEW_POLICIES = [
  { id: "seed-policy-renew-60",  name: "60课时优惠减免", value: 33300, valueB: 20000,  sort: 0 },
  { id: "seed-policy-renew-90",  name: "90课时",         value: 55500, valueB: 50000,  sort: 3 },
  { id: "seed-policy-renew-120", name: "120课时",        value: 88800, valueB: 50000,  sort: 5 },
  { id: "seed-policy-renew-150", name: "150课时以上",    value: 0,     valueB: 100000, sort: 8 },
];

async function loadDiscountPolicies(prisma) {
  let n = 0;
  for (const p of NEW_POLICIES) {
    // re-id 收敛：存量随机 id 行先对齐成 seed-* id（自然键 name+businessType），再 upsert（幂等）
    await reconcileId(prisma.discountPolicy, { name: p.name, businessType: "new" }, p.id, `招新政策「${p.name}」`);
    const data = {
      name: p.name, type: p.type, value: p.value, valueB: p.valueB,
      scope: 1, applyTo: p.applyTo, businessType: "new",
      needApproval: true, approverType: 1, approverUserId: null,
      sort: p.sort, status: 1,
    };
    await prisma.discountPolicy.upsert({ where: { id: p.id }, update: data, create: { id: p.id, ...data } });
    n++;
  }
  for (const p of RENEW_POLICIES) {
    await reconcileId(prisma.discountPolicy, { name: p.name, businessType: "renew" }, p.id, `续费政策「${p.name}」`);
    const data = {
      name: p.name, type: 3, value: p.value, valueB: p.valueB,
      scope: 2, applyTo: "tuition", businessType: "renew",
      needApproval: false, approverType: 1, approverUserId: null,
      sort: p.sort, status: 1,
    };
    await prisma.discountPolicy.upsert({ where: { id: p.id }, update: data, create: { id: p.id, ...data } });
    n++;
  }
  console.log(`  ✓ 优惠政策: 招新 ${NEW_POLICIES.length} + 续费 ${RENEW_POLICIES.length} = ${n}`);
  return n;
}

module.exports = { loadDiscountPolicies, NEW_POLICIES, RENEW_POLICIES };
