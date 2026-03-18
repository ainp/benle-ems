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
export const importSchoolDictRowSchema = z.object({
  name: z.string().min(1, "学校名称不能为空").max(200),
  level: z.string().min(1, "学校类型不能为空"),
  city: z.string().min(1, "城市不能为空"),
  district: z.string().min(1, "区划不能为空"),
  address: z.string().max(500).optional(),
});

export type SchoolDictQueryInput = z.infer<typeof schoolDictQuerySchema>;
export type CreateSchoolDictInput = z.infer<typeof createSchoolDictSchema>;
export type UpdateSchoolDictInput = z.infer<typeof updateSchoolDictSchema>;
