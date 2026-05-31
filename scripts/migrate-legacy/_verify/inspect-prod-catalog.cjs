// 只读：prod 课程目录 / 优惠政策当前 id 态（re-id 前现状核对）。
// 在 prod 容器 /app 下跑：docker exec app-claude node /app/scripts/.../inspect-prod-catalog.cjs
// 用 DIRECT_URL(superuser) 绕 RLS。绝不写库。
const { PrismaClient } = require("@prisma/client");
const url = process.env.DIRECT_URL || process.env.DATABASE_URL;
const p = new PrismaClient({ datasources: { db: { url } } });
const isSeed = (id) => typeof id === "string" && id.startsWith("seed-");
const sum = (a) => `total=${a.length} seed=${a.filter((x) => isSeed(x.id)).length} rand=${a.filter((x) => !isSeed(x.id)).length}`;
async function main() {
  const pol = await p.discountPolicy.findMany({ select: { id: true, name: true, businessType: true }, orderBy: { name: "asc" } });
  const cou = await p.course.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } });
  const cat = await p.courseCategory.findMany({ select: { id: true, name: true, parentId: true }, orderBy: { name: "asc" } });
  const sku = await p.courseSku.findMany({ select: { id: true, name: true, courseId: true, renewalDiscountPolicyId: true }, orderBy: { name: "asc" } });
  console.log("== 优惠政策 ==", sum(pol));
  pol.forEach((x) => console.log(`  ${isSeed(x.id) ? "S" : "R"} ${x.id} | ${x.name} | ${x.businessType}`));
  console.log("== 课程 ==", sum(cou));
  cou.forEach((x) => console.log(`  ${isSeed(x.id) ? "S" : "R"} ${x.id} | ${x.name}`));
  console.log("== 分类 ==", sum(cat));
  cat.forEach((x) => console.log(`  ${isSeed(x.id) ? "S" : "R"} ${x.id} | ${x.name} | parent=${x.parentId}`));
  console.log("== SKU ==", sum(sku));
  sku.forEach((x) => console.log(`  ${isSeed(x.id) ? "S" : "R"} ${x.id} | ${x.name} | course=${x.courseId} | renew=${x.renewalDiscountPolicyId}`));
  // 自然键重复检测（reconcile 会对重复抛错，提前暴露）
  const dupKey = (arr, keyFn) => {
    const m = {};
    arr.forEach((x) => { const k = keyFn(x); (m[k] = m[k] || []).push(x.id); });
    return Object.entries(m).filter(([, ids]) => ids.length > 1);
  };
  const polDup = dupKey(pol, (x) => `${x.name}|${x.businessType}`);
  const couDup = dupKey(cou, (x) => x.name);
  console.log("== 自然键重复（应为空）==");
  console.log("  政策(name+businessType):", JSON.stringify(polDup));
  console.log("  课程(name):", JSON.stringify(couDup));
}
main().catch((e) => { console.error("FATAL:", e.message); process.exit(1); }).finally(() => p.$disconnect());
