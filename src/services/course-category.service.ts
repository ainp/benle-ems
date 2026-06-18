import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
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

/**
 * 更新分类
 * - 仅当 input 显式带 parentId 字段时才改父级（缺省=不动），支持置 null（移回顶级）。
 * - 守卫两级层级不变式（全站 UI 与 getCategoryTree 仅支持父→子两级）：
 *   ① 父级不能是自身；② 目标父级必须存在且本身是顶级；③ 自身若已有子分类则不可再降为子级。
 */
export async function updateCategory(
  id: string,
  input: Partial<CreateCategoryInput> & { parentId?: string | null },
) {
  const data: Prisma.CourseCategoryUncheckedUpdateInput = {
    ...(input.name && { name: input.name }),
    ...(input.sort !== undefined && { sort: input.sort }),
  };

  if ("parentId" in input) {
    const newParentId = input.parentId || null; // ""/undefined/null 一律视为「顶级」
    if (newParentId) {
      if (newParentId === id) throw new Error("父分类不能是自身");
      const parent = await prisma.courseCategory.findFirst({
        where: { id: newParentId, deletedAt: null },
        select: { parentId: true },
      });
      if (!parent) throw new Error("父分类不存在");
      if (parent.parentId) throw new Error("仅支持两级分类，父分类必须是顶级分类");
      const childCount = await prisma.courseCategory.count({
        where: { parentId: id, deletedAt: null },
      });
      if (childCount > 0) throw new Error("该分类下已有子分类，不能再移动到其他分类下（仅支持两级）");
    }
    data.parentId = newParentId;
  }

  return prisma.courseCategory.update({ where: { id }, data });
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
