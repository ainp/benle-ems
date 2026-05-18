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
  /** 标准档学费（分）；null = 该规格在标准档校区不销售（与 SKU.price 联动） */
  tuition: z.number().int().min(0, "学费不能为负").nullable().optional(),
  /** 优惠档学费（分）；null = 该规格在优惠档校区不销售；非 null 时 SKU.priceB 也必须非 null */
  tuitionB: z.number().int().min(0).nullable().optional(),
  textbookGoodsId: z.string().nullable().optional(),
  /** 标准档教材金额（分） */
  textbookPrice: z.number().int().min(0, "教材金额不能为负").nullable().optional(),
  /** 优惠档教材金额（分），null = 同 textbookPrice */
  textbookPriceB: z.number().int().min(0).nullable().optional(),
});

const seasonalitySchema = z.enum(["seasonal", "rolling"]).default("seasonal");

/** SKU 业务规则共用 refine：
 * 1) price 和 priceB 至少一个非空（否则该 SKU 任何校区都不可售）
 * 2) 顶层 price 非空时，每期 tuition 必须非空（否则订单算不出价）
 * 3) 顶层 priceB 非空时，每期至少 tuition 或 tuitionB 之一非空（tuitionB 留空时 fallback 到 tuition）
 * 4) availableCampusIds 数组元素必须为非空字符串
 */
function applySkuRules<T extends z.ZodTypeAny>(schema: T) {
  return schema
    .refine((v: { periodTemplates: { seqNo: number }[] }) => {
      const seqs = v.periodTemplates.map((t) => t.seqNo);
      return new Set(seqs).size === seqs.length;
    }, { message: "期序号不能重复", path: ["periodTemplates"] })
    .refine((v: { seasonality?: string; periodTemplates: { allowedSeasons: string[] }[] }) => {
      if (v.seasonality === "rolling") return true;
      return v.periodTemplates.every((t) => t.allowedSeasons.length > 0);
    }, { message: "分季节 SKU 的每期需要至少选择 1 个季节", path: ["periodTemplates"] })
    .refine((v: { price?: number | null; priceB?: number | null }) => {
      const hasA = v.price != null && v.price >= 0;
      const hasB = v.priceB != null && v.priceB >= 0;
      return hasA || hasB;
    }, { message: "标准价 / 优惠价 至少需填一个（否则该规格任何校区都不可售）", path: ["price"] })
    .refine((v: {
      price?: number | null;
      periodTemplates: { tuition?: number | null }[];
    }) => {
      // 顶层 price 非空 → 每期 tuition 必须非空
      if (v.price == null) return true;
      return v.periodTemplates.every((t) => t.tuition != null);
    }, { message: "标准价非空时，每期标准档学费均需填写", path: ["periodTemplates"] })
    .refine((v: {
      priceB?: number | null;
      periodTemplates: { tuition?: number | null; tuitionB?: number | null }[];
    }) => {
      // 顶层 priceB 非空 → 每期至少 tuition 或 tuitionB 之一非空（tuitionB 留空时 fallback tuition）
      if (v.priceB == null) return true;
      return v.periodTemplates.every((t) => t.tuition != null || t.tuitionB != null);
    }, { message: "优惠价非空时，每期至少填写「标准档学费」或「优惠档学费」之一", path: ["periodTemplates"] });
}

/** 创建课程 SKU（课时规格） */
export const createSkuSchema = applySkuRules(z.object({
  courseId: z.string().min(1),
  name: z.string().max(200).optional(),
  /** 标准档价格（分）；null = 该规格在标准档校区不销售 */
  price: z.number().int().min(0, "价格不能为负").nullable().optional(),
  /** 优惠档价格（分）；null = 该规格在优惠档校区不销售 */
  priceB: z.number().int().min(0, "价格不能为负").nullable().optional(),
  kind: z.enum(["normal", "transfer_upgrade"]).default("normal"),
  seasonality: seasonalitySchema,
  /** 排序值，从 0 开始，越小越靠前 */
  sort: z.number().int().min(0).default(0),
  /** 精准可售校区白名单。null/空数组 = 按 price/priceB 推导；非空 = 仅这些校区可售 */
  availableCampusIds: z.array(z.string().min(1)).nullable().optional(),
  /** 招新优惠标记：该规格可享受 scope=1「仅招新优惠 SKU」类政策（如总经理优惠/教师子女/大客户优惠等） */
  isAnnualPlan: z.boolean().default(false),
  /** 续费优惠档位绑定：精确指向一条 type=3 续费政策（null=不是续费优惠 SKU；与 isAnnualPlan 不互斥） */
  renewalDiscountPolicyId: z.string().min(1).nullable().optional(),
  periodTemplates: z.array(periodTemplateSchema).min(1, "至少需要 1 期"),
}));

/** 更新 SKU（和创建结构一致） */
export const updateSkuSchema = applySkuRules(z.object({
  name: z.string().max(200).optional(),
  price: z.number().int().min(0, "价格不能为负").nullable().optional(),
  priceB: z.number().int().min(0, "价格不能为负").nullable().optional(),
  kind: z.enum(["normal", "transfer_upgrade"]).default("normal"),
  seasonality: seasonalitySchema,
  sort: z.number().int().min(0).default(0),
  availableCampusIds: z.array(z.string().min(1)).nullable().optional(),
  isAnnualPlan: z.boolean().default(false),
  renewalDiscountPolicyId: z.string().min(1).nullable().optional(),
  periodTemplates: z.array(periodTemplateSchema).min(1, "至少需要 1 期"),
}));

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
