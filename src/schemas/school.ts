import { z } from "zod";

/** 创建校区学校关联（启用学校到校区） */
export const createCampusSchoolSchema = z.object({
  schoolDictId: z.string().min(1, "请选择学校字典条目"),
  campusId: z.string().min(1, "请选择校区"),
});

/** 添加到字典并启用到校区（一步完成） */
export const addToDictAndEnableSchema = z.object({
  campusId: z.string().min(1, "请选择校区"),
  name: z.string().min(1, "请输入学校名称").max(200),
  level: z.string().min(1, "请选择学校类型"),
  city: z.string().min(1, "请输入城市"),
  district: z.string().min(1, "请输入区划"),
  address: z.string().max(500).optional(),
});

export type CreateCampusSchoolInput = z.infer<typeof createCampusSchoolSchema>;
export type AddToDictAndEnableInput = z.infer<typeof addToDictAndEnableSchema>;

/** 学校字典查询 */
export const schoolDictQuerySchema = z.object({
  keyword: z.string().optional(),
  city: z.string().optional(),
  district: z.string().optional(),
  level: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});

/** 创建学校字典条目 */
export const createSchoolDictSchema = z.object({
  name: z.string().min(1, "请输入学校名称").max(200),
  level: z.string().min(1, "请选择学校类型"),
  city: z.string().min(1, "请输入城市"),
  district: z.string().min(1, "请输入区划"),
  address: z.string().max(500).optional(),
});

/** 更新学校字典条目 */
export const updateSchoolDictSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  level: z.string().optional(),
  district: z.string().optional(),
  address: z.string().max(500).optional(),
});

/** 导入学校字典行数据 */
// 城市/名称字段疑似列错位或表头行被当数据的特征词（防 Excel 列顺序错/含表头入库，2026-06-02）
const SCHOOL_OR_HEADER_KW = /学校|幼儿园|小学|初中|中学|高中|学院|机构名称|办学类型|所属区划|学校名称|学校地址/;
export const importSchoolDictRowSchema = z.object({
  name: z.string().min(1, "学校名称不能为空").max(200)
    .refine((n) => !/^(幼儿园|小学|初中|中学|高中|办学类型|学校名称)$/.test(n.trim()),
      "学校名称疑似为类型/表头行（列顺序应为：城市、学校名称、所属区划、学校地址）"),
  level: z.string().min(1, "学校类型不能为空"),
  city: z.string().min(1, "城市不能为空").max(20, "城市名过长，疑似列错位（应为城市，如珠海/东莞）")
    .refine((c) => !SCHOOL_OR_HEADER_KW.test(c.trim()),
      "城市字段疑似填入了学校名/表头（列顺序应为：城市、学校名称、所属区划、学校地址）"),
  district: z.string().min(1, "区划不能为空"),
  address: z.string().max(500).optional(),
});

export type SchoolDictQueryInput = z.infer<typeof schoolDictQuerySchema>;
export type CreateSchoolDictInput = z.infer<typeof createSchoolDictSchema>;
export type UpdateSchoolDictInput = z.infer<typeof updateSchoolDictSchema>;
