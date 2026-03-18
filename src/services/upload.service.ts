import { PutObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { r2, R2_BUCKET, R2_PUBLIC_URL } from "@/lib/r2";
import crypto from "crypto";

/** 支持的文件类型 */
const ALLOWED_TYPES: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "application/pdf": ".pdf",
};

const MAX_SIZE = 10 * 1024 * 1024; // 10MB

/** 生成唯一文件名 */
function generateKey(folder: string, ext: string): string {
  const date = new Date();
  const dateStr = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("");
  const hash = crypto.randomBytes(8).toString("hex");
  return `${folder}/${dateStr}/${hash}${ext}`;
}

/** 直接上传文件到 R2 */
export async function uploadFile(file: Buffer, contentType: string, folder = "uploads") {
  const ext = ALLOWED_TYPES[contentType];
  if (!ext) throw new Error(`不支持的文件类型: ${contentType}`);
  if (file.length > MAX_SIZE) throw new Error(`文件大小超过限制 (${MAX_SIZE / 1024 / 1024}MB)`);

  const key = generateKey(folder, ext);

  await r2.send(new PutObjectCommand({
    Bucket: R2_BUCKET,
    Key: key,
    Body: file,
    ContentType: contentType,
  }));

  const url = R2_PUBLIC_URL ? `${R2_PUBLIC_URL}/${key}` : key;
  return { key, url };
}

/** 生成预签名上传 URL（客户端直传） */
export async function getPresignedUploadUrl(contentType: string, folder = "uploads") {
  const ext = ALLOWED_TYPES[contentType];
  if (!ext) throw new Error(`不支持的文件类型: ${contentType}`);

  const key = generateKey(folder, ext);

  const url = await getSignedUrl(
    r2,
    new PutObjectCommand({
      Bucket: R2_BUCKET,
      Key: key,
      ContentType: contentType,
    }),
    { expiresIn: 600 } // 10 分钟有效
  );

  const publicUrl = R2_PUBLIC_URL ? `${R2_PUBLIC_URL}/${key}` : key;
  return { uploadUrl: url, key, publicUrl };
}

/** 删除文件 */
export async function deleteFile(key: string) {
  await r2.send(new DeleteObjectCommand({
    Bucket: R2_BUCKET,
    Key: key,
  }));
}
