import { z } from "zod";

// ======================== 附件 ========================

export const attachmentSchema = z.object({
  type: z.enum(["image", "audio", "video", "file"]),
  fileName: z.string().min(1).max(500),
  fileKey: z.string().min(1).max(500),
  fileUrl: z.string().min(1).max(1000),
  // 小程序上传不一定填真实 size（部分入口直接传 0），后端有 ALLOWED_MIME_TYPES + 七牛 fsizeLimit 双重兜底
  fileSize: z.number().int().nonnegative(),
  mimeType: z.string().min(1).max(100),
  duration: z.number().int().optional(),
  width: z.number().int().optional(),
  height: z.number().int().optional(),
  thumbnailUrl: z.string().max(1000).optional(),
  sort: z.number().int().optional(),
});

// ======================== 创建/编辑作业 ========================

export const createHomeworkSchemaV2 = z.object({
  classId: z.string().min(1, "请选择班级"),
  scheduleId: z.string().optional(),
  title: z.string().min(1, "请输入作业标题").max(200),
  content: z.string().optional(),
  contentFormat: z.number().int().min(1).max(2).optional(),
  expiryDate: z.string().optional(),
  requireImage: z.boolean().optional(),
  requireAudio: z.boolean().optional(),
  requireVideo: z.boolean().optional(),
  status: z.number().int().min(0).max(2).optional(),
  studentIds: z.array(z.string()).optional(),
  attachments: z.array(attachmentSchema).optional(),
});

export const updateHomeworkSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  content: z.string().optional(),
  contentFormat: z.number().int().min(1).max(2).optional(),
  expiryDate: z.string().nullable().optional(),
  requireImage: z.boolean().optional(),
  requireAudio: z.boolean().optional(),
  requireVideo: z.boolean().optional(),
  status: z.number().int().min(0).max(2).optional(),
  scheduleId: z.string().optional(),
  studentIds: z.array(z.string()).optional(),
  attachments: z.array(attachmentSchema).optional(),
});

// ======================== 学生提交 ========================

export const submitHomeworkSchema = z.object({
  attachments: z.array(attachmentSchema).min(1, "请至少上传一个附件"),
});

// ======================== 批改 ========================

export const gradeSubmissionSchema = z.object({
  score: z.number().int().min(0).max(100).optional(),
  feedback: z.string().optional(),
});

// ======================== 标注 ========================

export const saveAnnotationSchema = z.object({
  annotations: z.string().min(1, "标注数据不能为空"),
});

// ======================== 类型导出 ========================

export type CreateHomeworkSchemaV2 = z.infer<typeof createHomeworkSchemaV2>;
export type UpdateHomeworkSchema = z.infer<typeof updateHomeworkSchema>;
export type SubmitHomeworkSchema = z.infer<typeof submitHomeworkSchema>;
export type GradeSubmissionSchema = z.infer<typeof gradeSubmissionSchema>;
export type AttachmentSchema = z.infer<typeof attachmentSchema>;
