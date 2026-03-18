import { z } from "zod";

/** 创建学生 */
export const createStudentSchema = z.object({
  name: z.string().min(1, "请输入学生姓名").max(100),
  nickname: z.string().max(100).optional(),
  mobile: z
    .string()
    .min(1, "请输入手机号")
    .regex(/^1[3-9]\d{9}$/, "请输入正确的手机号"),
  gender: z.number().int().min(1).max(2).optional(),
  birthday: z.string().optional(),
  campusId: z.string().min(1, "请选择校区"),
});

/** 更新学生 */
export const updateStudentSchema = createStudentSchema.partial().extend({
  // 编辑时手机号仍为必填
  mobile: z
    .string()
    .min(1, "请输入手机号")
    .regex(/^1[3-9]\d{9}$/, "请输入正确的手机号"),
});

/** 更新学生详细信息 */
export const updateStudentDetailSchema = z.object({
  campusSchoolId: z.string().max(50).nullable().optional(),
  schoolClass: z.string().max(100).optional(),
  grade: z.string().max(50).optional(),
  parentName: z.string().max(100).optional(),
  parentRelation: z.string().max(50).optional(),
  parentProfession: z.string().max(100).optional(),
  parentIdNo: z.string().max(50).optional(),
  parentIdType: z.string().max(20).optional(),
  areaId: z.string().max(50).optional(),
  detailAddress: z.string().max(500).optional(),
  wechatId: z.string().max(100).optional(),
});

/** 学生表单 schema（创建时同时携带 detail 字段） */
export const studentFormSchema = createStudentSchema.extend({
  campusSchoolId: z.string().max(50).nullable().optional(),
  schoolClass: z.string().max(100).optional(),
  grade: z.string().max(50).optional(),
  detailAddress: z.string().max(500).optional(),
});

/** 学生列表查询 */
export const studentQuerySchema = z.object({
  campusId: z.string().min(1, "请选择校区"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  keyword: z.string().optional(),
  salesUserId: z.string().optional(), // sales 角色行级过滤
  teacherUserId: z.string().optional(), // teacher 角色行级过滤
});

export type CreateStudentInput = z.infer<typeof createStudentSchema>;
export type UpdateStudentInput = z.infer<typeof updateStudentSchema>;
export type UpdateStudentDetailInput = z.infer<typeof updateStudentDetailSchema>;
export type StudentFormInput = z.infer<typeof studentFormSchema>;
export type StudentQueryInput = z.infer<typeof studentQuerySchema>;
