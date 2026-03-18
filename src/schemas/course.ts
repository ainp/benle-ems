import { z } from "zod";

/** 创建课程分类 */
export const createCategorySchema = z.object({
  name: z.string().min(1, "请输入分类名称").max(200),
  parentId: z.string().optional(),
  sort: z.number().int().default(0),
});

/** 创建课程 SPU */
export const createCourseSchema = z.object({
  name: z.string().min(1, "请输入课程名称").max(200),
  categoryId: z.string().min(1, "请选择课程分类"),
  seasonTag: z.string().optional(),
  description: z.string().optional(),
  picUrl: z.string().optional(),
  status: z.number().int().default(1),
});

export const updateCourseSchema = createCourseSchema.partial();

/** 创建课程 SKU（课时规格） */
export const createSkuSchema = z.object({
  courseId: z.string().min(1),
  name: z.string().max(200).optional(),
  price: z.number().int().min(0, "价格不能为负"),  // 标准档价格（分）
  priceB: z.number().int().min(0, "价格不能为负").optional(),  // 优惠档价格（分）
  period: z.number().int().min(1, "课时数至少为1"),
});

/** 课程列表查询 */
export const courseQuerySchema = z.object({
  categoryId: z.string().optional(),
  keyword: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type CreateCourseInput = z.infer<typeof createCourseSchema>;
export type UpdateCourseInput = z.infer<typeof updateCourseSchema>;
export type CreateSkuInput = z.infer<typeof createSkuSchema>;
export type CourseQueryInput = z.infer<typeof courseQuerySchema>;
