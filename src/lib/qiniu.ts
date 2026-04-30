import qiniu from "qiniu";

/* ───── 环境变量 ───── */
const QINIU_ACCESS_KEY = process.env.QINIU_ACCESS_KEY || "";
const QINIU_SECRET_KEY = process.env.QINIU_SECRET_KEY || "";
export const QINIU_BUCKET = process.env.QINIU_BUCKET || "ems";
/** 七牛 CDN 域名，如 https://cdn.ems.ben-le.cn */
export const QINIU_CDN_URL = process.env.QINIU_CDN_URL || "";

/* ───── SDK 实例 ───── */
const mac = new qiniu.auth.digest.Mac(QINIU_ACCESS_KEY, QINIU_SECRET_KEY);

const config = new qiniu.conf.Config();

/** BucketManager — 用于服务端删除文件 */
export const bucketManager = new qiniu.rs.BucketManager(mac, config);

/* ───── Token 生成 ───── */

interface TokenOptions {
  /** 存储目录前缀，如 "homework/content" */
  folder: string;
  /** MIME 类型，如 "image/jpeg" */
  contentType: string;
  /** 文件大小（字节），用于限制上传体积 */
  fileSize?: number;
  /** Token 有效期（秒），默认 1800（30分钟） */
  expires?: number;
  /** 上传完成后的回调 URL（可选） */
  callbackUrl?: string;
}

/**
 * 生成七牛云客户端直传 Token
 *
 * 返回值:
 * - token: 上传凭证
 * - key: 文件在 bucket 中的完整路径
 * - uploadUrl: 客户端应上传到的七牛区域地址
 */
export function generateUploadToken(options: TokenOptions) {
  if (!QINIU_ACCESS_KEY || !QINIU_SECRET_KEY) {
    throw new Error("七牛云未配置：请在环境变量中设置 QINIU_ACCESS_KEY 和 QINIU_SECRET_KEY");
  }
  const { folder, contentType, fileSize, expires = 1800, callbackUrl } = options;

  // 生成唯一 key: folder/YYYYMMDD/randomHex.ext
  const ext = getExtFromMime(contentType);
  const date = new Date();
  const dateStr = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("");
  const hash = Array.from(crypto.getRandomValues(new Uint8Array(8)))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const key = `${folder}/${dateStr}/${hash}${ext}`;

  // 构建上传策略
  const putPolicy = new qiniu.rs.PutPolicy({
    scope: `${QINIU_BUCKET}:${key}`, // 指定 key，防止客户端覆盖
    expires,
    mimeLimit: contentType,          // 限制 MIME 类型
    fsizeLimit: fileSize || undefined,
    returnBody: JSON.stringify({
      key: "$(key)",
      hash: "$(etag)",
      fsize: "$(fsize)",
      mimeType: "$(mimeType)",
      imageInfo: "$(imageInfo)",
    }),
    ...(callbackUrl
      ? {
          callbackUrl,
          callbackBody: JSON.stringify({
            key: "$(key)",
            hash: "$(etag)",
            fsize: "$(fsize)",
            mimeType: "$(mimeType)",
          }),
          callbackBodyType: "application/json",
        }
      : {}),
  });

  const token = putPolicy.uploadToken(mac);
  // 私有 Bucket：存储相对路径 /api/file/{key}，通过服务端签名 + 302 重定向访问
  const url = `/api/file/${key}`;

  return {
    token,
    key,
    url,
    // 华南区域上传地址（七牛华南节点）
    uploadUrl: "https://up-z2.qiniup.com",
  };
}

/* ───── MIME → 扩展名 ───── */
const MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "application/pdf": ".pdf",
  "audio/mpeg": ".mp3",
  "audio/mp4": ".m4a",
  "audio/x-m4a": ".m4a",
  "audio/aac": ".aac",
  "audio/webm": ".webm",
  "audio/wav": ".wav",
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "video/webm": ".webm",
};

function getExtFromMime(mime: string): string {
  return MIME_TO_EXT[mime] || ".bin";
}

/* ───── 私有 Bucket 签名 ───── */

/**
 * 为七牛云私有 Bucket 文件生成带签名的下载 URL
 *
 * @param key - 文件在 bucket 中的路径（如 "homework/content/20260418/abc.jpg"）
 * @param expires - 签名有效期（秒），默认 3600（1小时）
 * @returns 签名后的完整 URL，可直接访问
 */
export function signPrivateUrl(key: string, expires = 3600): string {
  if (!QINIU_ACCESS_KEY || !QINIU_SECRET_KEY || !QINIU_CDN_URL) {
    throw new Error("七牛云未配置：无法生成签名 URL");
  }
  const deadline = Math.floor(Date.now() / 1000) + expires;
  return bucketManager.privateDownloadUrl(QINIU_CDN_URL, key, deadline);
}

/** 支持的 MIME 类型集合（供校验用） */
export const ALLOWED_MIME_TYPES = new Set(Object.keys(MIME_TO_EXT));

/** 按媒体类别的大小上限 */
const SIZE_LIMITS: Record<string, number> = {
  image: 5 * 1024 * 1024,        // 5MB
  audio: 20 * 1024 * 1024,       // 20MB
  video: 100 * 1024 * 1024,      // 100MB
  application: 10 * 1024 * 1024, // 10MB（PDF 等）
};

/** 获取文件大小上限 */
export function getSizeLimit(contentType: string): number {
  const category = contentType.split("/")[0];
  return SIZE_LIMITS[category] ?? 10 * 1024 * 1024;
}
