// 只读：查 prod 相关 FK 的 ON UPDATE 类型（confupdtype: c=cascade n=setnull a=noaction r=restrict d=setdefault）。
// docker exec app-claude node /app/check-fk.cjs
const { PrismaClient } = require("@prisma/client");
const url = process.env.DIRECT_URL || process.env.DATABASE_URL;
const p = new PrismaClient({ datasources: { db: { url } } });
async function main() {
  const rows = await p.$queryRawUnsafe(`
    SELECT conname, confupdtype
    FROM pg_constraint
    WHERE contype='f' AND conname IN (
      'course_categories_parentId_fkey',
      'courses_categoryId_fkey',
      'course_skus_courseId_fkey',
      'course_skus_renewalDiscountPolicyId_fkey',
      'course_sku_period_templates_skuId_fkey',
      'classes_categoryId_fkey','classes_courseId_fkey',
      'class_hours_rootCategoryId_fkey','class_hours_courseId_fkey',
      'order_items_skuId_fkey','order_items_courseId_fkey',
      'order_discounts_discountPolicyId_fkey',
      'refunds_courseId_fkey','combination_skus_skuId_fkey'
    )
    ORDER BY conname;
  `);
  const m = { c: "CASCADE", n: "SET NULL", a: "NO ACTION", r: "RESTRICT", d: "SET DEFAULT" };
  rows.forEach((r) => console.log(`${r.confupdtype === "c" ? "✅" : "⚠️ "} ${r.conname} : ON UPDATE ${m[r.confupdtype] || r.confupdtype}`));
  const notCascade = rows.filter((r) => r.confupdtype !== "c");
  console.log(`\n非 CASCADE 的 FK: ${notCascade.length} 个` + (notCascade.length ? " —— re-id 父行会让这些子引用悬空/报错" : "（全 CASCADE，re-id 安全）"));
}
main().catch((e) => { console.error("FATAL:", e.message); process.exit(1); }).finally(() => p.$disconnect());
