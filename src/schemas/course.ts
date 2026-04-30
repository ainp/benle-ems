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

/** 期模板（SKU 下的 1~n 期） */
export const seasonEnum = z.enum(["spring", "summer", "autumn", "winter"]);
export const periodTemplateSchema = z.object({
  seqNo: z.number().int().min(1, "期序号至少为 1"),
  /** seasonal SKU 时至少 1 季；rolling SKU 时可空 */
  allowedSeasons: z.array(seasonEnum).default([]),
  periodHours: z.number().int().min(1, "该期课时数至少为 1"),
  tuition: z.number().int().min(0, "学费不能为负"),
  textbookGoodsId: z.string().nullable().optional(),
  textbookPrice: z.number().int().min(0, "教材金额不能为负").default(0),
});

const seasonalitySchema = z.enum(["seasonal", "rolling"]).default("seasonal");

/** 创建课程 SKU（课时规格） */
export const createSkuSchema = z.object({
  courseId: z.string().min(1),
  name: z.string().max(200).optional(),
  price: z.number().int().min(0, "价格不能为负"),  // 标准档价格（分）
  priceB: z.number().int().min(0, "价格不能为负").optional(),  // 优惠档价格（分）
  kind: z.enum(["normal", "transfer_upgrade"]).default("normal"),
  seasonality: seasonalitySchema,
  periodTemplates: z.array(periodTemplateSchema).min(1, "至少需要 1 期"),
}).refine((v) => {
  const seqs = v.periodTemplates.map((t) => t.seqNo);
  return new Set(seqs).size === seqs.length;
}, { message: "期序号不能重复", path: ["periodTemplates"] }).refine((v) => {
  // seasonal SKU 每期至少 1 个季节；rolling SKU 不要求
  if (v.seasonality === "rolling") return true;
  return v.periodTemplates.every((t) => t.allowedSeasons.length > 0);
}, { message: "分季节 SKU 的每期需要至少选择 1 个季节", path: ["periodTemplates"] });

/** 更新 SKU（和创建结构一致） */
export const updateSkuSchema = z.object({
  name: z.string().max(200).optional(),
  price: z.number().int().min(0, "价格不能为负"),
  priceB: z.number().int().min(0, "价格不能为负").optional(),
  kind: z.enum(["normal", "transfer_upgrade"]).default("normal"),
  seasonality: seasonalitySchema,
  periodTemplates: z.array(periodTemplateSchema).min(1, "至少需要 1 期"),
}).refine((v) => {
  const seqs = v.periodTemplates.map((t) => t.seqNo);
  return new Set(seqs).size === seqs.length;
}, { message: "期序号不能重复", path: ["periodTemplates"] }).refine((v) => {
  if (v.seasonality === "rolling") return true;
  return v.periodTemplates.every((t) => t.allowedSeasons.length > 0);
}, { message: "分季节 SKU 的每期需要至少选择 1 个季节", path: ["periodTemplates"] });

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
export type UpdateSkuInput = z.infer<typeof updateSkuSchema>;
export type PeriodTemplateInput = z.infer<typeof periodTemplateSchema>;
export type SeasonCode = z.infer<typeof seasonEnum>;
export type CourseQueryInput = z.infer<typeof courseQuerySchema>;
