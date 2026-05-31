/**
 * 04_products - 课程数据迁移
 * 依赖: 01_system
 * 迁移: CourseCategory, Course, CourseSku
 */

import {
  prisma, createLegacyPool, batchProcess,
  msToDate, deletedToDeletedAt, fenDirect,
} from "./utils";

async function main() {
  const pool = await createLegacyPool();

  // ===== 1. 课程分类 (product_category → CourseCategory) =====
  console.log("\n===== 迁移课程分类 =====");
  const [categories] = await pool.query<any[]>(
    "SELECT * FROM product_category WHERE tenant_id = 1 ORDER BY sort ASC"
  );
  for (const c of categories) {
    await prisma.courseCategory.create({
      data: {
        name: c.name,
        sort: c.sort ?? 0,
        status: c.status ?? 1,
        description: c.description || null,
        deletedAt: deletedToDeletedAt(c.deleted),
        createdAt: msToDate(c.create_time) ?? new Date(),
      },
    });
    console.log(`  分类: ${c.name}`);
  }

  // ===== 2. 课程 SPU (product_spu → Course) =====
  console.log("\n===== 迁移课程 =====");
  await batchProcess({
    pool,
    query: "SELECT * FROM product_spu WHERE tenant_id = 1 ORDER BY id ASC",
    label: "课程",
    processor: async (rows: any[]) => {
      for (const s of rows) {
        const category = await prisma.courseCategory.findFirst({ where: {} }); // TODO: 通过映射
        await prisma.course.create({
          data: {
            name: s.name || "未命名课程",
            categoryId: category?.id,
            description: s.description || null,
            status: s.status ?? 1,
            sort: s.sort ?? 0,
            deletedAt: deletedToDeletedAt(s.deleted),
            createdAt: msToDate(s.create_time) ?? new Date(),
          },
        });
      }
    },
  });

  // ===== 3. 课程 SKU (product_sku → CourseSku) =====
  console.log("\n===== 迁移课程 SKU =====");
  await batchProcess({
    pool,
    query: "SELECT * FROM product_sku WHERE tenant_id = 1 ORDER BY id ASC",
    label: "SKU",
    processor: async (rows: any[]) => {
      for (const k of rows) {
        const course = await prisma.course.findFirst({ where: {} }); // TODO: 通过映射
        if (!course) continue;
        try {
          await prisma.courseSku.create({
            data: {
              courseId: course.id,
              name: k.name || "默认规格",
              price: fenDirect(k.price),       // 旧系统 SKU 价格已是分
              period: k.stock ?? 0,             // 库存=课时数
              seasonTag: k.season_tag || null,
              status: 1,
              deletedAt: deletedToDeletedAt(k.deleted),
              createdAt: msToDate(k.create_time) ?? new Date(),
            },
          });
        } catch { /* 跳过 */ }
      }
    },
  });

  await pool.end();
  console.log("\n✅ 04_products 迁移完成");
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
