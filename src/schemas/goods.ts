import { z } from "zod";

/** 商品分类类型 */
export const goodsCategoryTypes = ["material", "other"] as const;
export const goodsCategoryTypeLabels: Record<string, string> = {
  material: "教材教辅",
  other: "其他",
};

/** 创建商品 */
export const createGoodsSchema = z.object({
  name: z.string().min(1, "请输入商品名称").max(200),
  categoryType: z.enum(goodsCategoryTypes).default("material"),
  price: z.number().int().min(0, "价格不能为负"),    // 标准档价格（分）
  priceB: z.number().int().min(0, "价格不能为负").optional(), // 优惠档价格（分）
  description: z.string().optional(),
  status: z.number().int().default(1),
  sort: z.number().int().default(0),
});

/** 更新商品 */
export const updateGoodsSchema = createGoodsSchema.partial();

export type CreateGoodsInput = z.infer<typeof createGoodsSchema>;
export type UpdateGoodsInput = z.infer<typeof updateGoodsSchema>;
