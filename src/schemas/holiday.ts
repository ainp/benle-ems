import { z } from "zod";

export const createHolidaySchema = z.object({
  name: z.string().min(1, "请输入假期名称").max(100),
  startDate: z.string().min(1, "请选择开始日期"),
  endDate: z.string().min(1, "请选择结束日期"),
  level: z.union([z.literal(1), z.literal(2)]),
  year: z.number().int().min(2020).max(2035),
  campusId: z.string().nullable().optional(),
  remark: z.string().optional(),
  sort: z.number().int().default(0),
  status: z.number().int().default(1),
});

export type CreateHolidayInput = z.infer<typeof createHolidaySchema>;

export const updateHolidaySchema = createHolidaySchema.partial();
export type UpdateHolidayInput = z.infer<typeof updateHolidaySchema>;

export const importHolidaysSchema = z.object({
  year: z.number().int().min(2020).max(2100),
  campusId: z.string().nullable().optional(),
  /** 选择导入的项；level 为可选覆盖，省略时用预设默认级别 */
  items: z.array(z.object({
    name: z.string().min(1),
    level: z.union([z.literal(1), z.literal(2)]).optional(),
  })).optional(),
});

export type ImportHolidaysInput = z.infer<typeof importHolidaysSchema>;
