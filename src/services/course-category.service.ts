import { prisma } from "@/lib/prisma";
import type { CreateCategoryInput } from "@/schemas/course";

// ========== 课程分类 ==========

/** 获取分类树 */
export async function getCategoryTree() {
  const categories = await prisma.courseCategory.findMany({
    where: { deletedAt: null },
    orderBy: { sort: "asc" },
  });

  // 构建树形结构
  const map = new Map(categories.map((c) => [c.id, { ...c, children: [] as typeof categories }]));
  const tree: (typeof categories[0] & { children: typeof categories })[] = [];

  for (const cat of map.values()) {
    if (cat.parentId && map.has(cat.parentId)) {
      map.get(cat.parentId)!.children.push(cat);
    } else {
      tree.push(cat);
    }
  }

  return tree;
}

/** 创建分类 */
export async function createCategory(input: CreateCategoryInput) {
  return prisma.courseCategory.create({
    data: { name: input.name, parentId: input.parentId || null, sort: input.sort },
  });
}

/** 更新分类 */
export async function updateCategory(id: string, input: Partial<CreateCategoryInput>) {
  return prisma.courseCategory.update({
    where: { id },
    data: {
      ...(input.name && { name: input.name }),
      ...(input.sort !== undefined && { sort: input.sort }),
    },
  });
}

/** 删除分类（软删除） */
export async function deleteCategory(id: string) {
  const [childCount, courseCount] = await Promise.all([
    prisma.courseCategory.count({ where: { parentId: id, deletedAt: null } }),
    prisma.course.count({ where: { categoryId: id, deletedAt: null } }),
  ]);
  if (childCount > 0) throw new Error("该分类下还有子分类，无法删除");
  if (courseCount > 0) throw new Error("该分类下还有课程，无法删除");

  return prisma.courseCategory.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}
