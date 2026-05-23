import { z } from "zod";

/**
 * DataExportJob API 入参白名单（M4 加盟商离场移交）
 *
 * .strict() 拒绝未知字段（参 lessons #185：API 直传 body 是经典缺陷面）
 *
 * v1 仅支持 scope='full' + format='xlsx'：单端到端覆盖加盟商 6 sheet 全量数据。
 * 后续需求（students_only / sqldump）按需扩枚举即可。
 */

export const EXPORT_SCOPES = ["full"] as const;
export type ExportScope = (typeof EXPORT_SCOPES)[number];

export const EXPORT_FORMATS = ["xlsx"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const EXPORT_STATUS_QUEUED = 0;
export const EXPORT_STATUS_PROCESSING = 1;
export const EXPORT_STATUS_SUCCESS = 2;
export const EXPORT_STATUS_FAILED = 3;

export const createDataExportJobSchema = z
  .object({
    organizationId: z.string().min(1, "缺少 organizationId"),
    scope: z.enum(EXPORT_SCOPES).default("full"),
    format: z.enum(EXPORT_FORMATS).default("xlsx"),
  })
  .strict();

export type CreateDataExportJobInput = z.infer<typeof createDataExportJobSchema>;

export const listDataExportJobsSchema = z
  .object({
    organizationId: z.string().min(1, "缺少 organizationId").optional(),
  })
  .strict();

export type ListDataExportJobsInput = z.infer<typeof listDataExportJobsSchema>;
