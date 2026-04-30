/**
 * 文件上传服务 — 七牛云版本
 *
 * 架构：客户端直传（PC/小程序 → 七牛云），服务端只负责：
 * 1. 生成上传 Token（generateUploadToken）
 * 2. 服务端上传（uploadFile，用于合同签名等场景）
 * 3. 删除文件（deleteFile）
 */
import qiniu from "qiniu";
import {
  generateUploadToken,
  bucketManager,
  QINIU_BUCKET,
  ALLOWED_MIME_TYPES,
  getSizeLimit,
} from "@/lib/qiniu";

/* ───── 导出 Token 生成 + 校验工具 ───── */
export { generateUploadToken, getSizeLimit };

/** 校验文件类型是否支持 */
export function validateContentType(contentType: string): void {
  if (!ALLOWED_MIME_TYPES.has(contentType)) {
    throw new Error(`不支持的文件类型: ${contentType}`);
  }
}

/* ───── 服务端直传（合同签名等小文件） ───── */

/** 服务端上传 Buffer 到七牛云（小文件，如签名图片、PDF 合同） */
export async function uploadFile(
  file: Buffer,
  contentType: string,
  folder = "system/uploads",
) {
  validateContentType(contentType);
  const limit = getSizeLimit(contentType);
  if (file.length > limit) {
    throw new Error(`文件大小超过限制 (${Math.round(limit / 1024 / 1024)}MB)`);
  }

  const { token, key, url } = generateUploadToken({
    folder,
    contentType,
    fileSize: file.length,
  });

  const formUploader = new qiniu.form_up.FormUploader(new qiniu.conf.Config());
  const putExtra = new qiniu.form_up.PutExtra();
  putExtra.mimeType = contentType;

  await formUploader.put(token, key, file, putExtra);

  return { key, url };
}

/* ───── 删除文件 ───── */

/** 删除七牛云上的文件（vouchers/ 前缀下的文件受保护，不可删除） */
export async function deleteFile(key: string) {
  if (key.startsWith("vouchers/")) {
    throw new Error("凭证类文件不允许删除");
  }
  await bucketManager.delete(QINIU_BUCKET, key);
}
