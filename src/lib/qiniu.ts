import qiniu from "qiniu";
import { env } from "@/lib/env";

/* ───── 环境变量（dev/prod 区别由 env.ts 校验） ───── */
const QINIU_ACCESS_KEY = env.QINIU_ACCESS_KEY;
const QINIU_SECRET_KEY = env.QINIU_SECRET_KEY;
export const QINIU_BUCKET = env.QINIU_BUCKET || "ems";
/** 七牛 CDN 域名，如 https://cdn.ems.ben-le.cn */
export const QINIU_CDN_URL = env.QINIU_CDN_URL;
/** 上传回调固定公网 URL（空=不启用回调）。签名端与验签端共用此常量，统一回调地址来源 */
export const QINIU_CALLBACK_URL = env.QINIU_CALLBACK_URL;

/* ───── SDK 实例 ───── */
const mac = new qiniu.auth.digest.Mac(QINIU_ACCESS_KEY, QINIU_SECRET_KEY);

const config = new qiniu.conf.Config();

/** BucketManager — 用于服务端删除文件 */
export const bucketManager = new qiniu.rs.BucketManager(mac, config);

/** 七牛云是否配置完整。`needCdn=false` 时仅检查 AK/SK（用于上传 token 不依赖 CDN 域名的场景） */
function isQiniuConfigured(needCdn = true): boolean {
  if (!QINIU_ACCESS_KEY || !QINIU_SECRET_KEY) return false;
  return needCdn ? Boolean(QINIU_CDN_URL) : true;
}

/**
 * 校验七牛上传回调的合法性（P3-5）。
 *
 * 七牛回调会在 Authorization 头带 `QBox <sign>`，用 SDK 的 isQiniuCallback 以 AK/SK 验签，
 * 防止任意人伪造回调 POST 污染日志/触发副作用。
 *
 * @param requestURI 完整回调 URL（含 scheme+host+path+query），即七牛配置的 callbackUrl
 * @param reqBody    原始请求体字符串
 * @param authHeader 请求的 Authorization 头
 */
export function verifyQiniuCallback(
  requestURI: string,
  reqBody: string | null,
  authHeader: string | null,
  contentType = "application/json",
): boolean {
  if (!authHeader) return false;
  try {
    return qiniu.util.isQiniuCallback(mac, requestURI, reqBody, authHeader, {
      reqMethod: "POST",
      reqContentType: contentType,
    });
  } catch {
    return false;
  }
}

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
  if (!isQiniuConfigured(false)) {
    throw new Error("七牛云未配置：请在环境变量中设置 QINIU_ACCESS_KEY 和 QINIU_SECRET_KEY");
  }
  // callbackUrl 缺省回退到 env 固定公网 URL（QINIU_CALLBACK_URL 为空时仍不启用回调）
  const { folder, contentType, fileSize, expires = 1800, callbackUrl = QINIU_CALLBACK_URL || undefined } = options;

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
    // 不要加 imageInfo：七牛把它展开为对象字面量，但外层 JSON.stringify 会再包一次引号，导致返回 body 非法 JSON
    returnBody: JSON.stringify({
      key: "$(key)",
      hash: "$(etag)",
      fsize: "$(fsize)",
      mimeType: "$(mimeType)",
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
  // 私有 Bucket：存储相对路径 /api/file/{key}（持久化到 DB），
  // 出口由 signAttachmentUrl 现签 CDN 直连 URL 给客户端
  const url = `/api/file/${key}`;

  // 客户端上传完立刻预览用（避免相对路径在小程序里无法加载）
  // 七牛未配置时回退到相对路径（本地开发场景）
  const previewUrl = isQiniuConfigured() ? signPrivateUrl(key, expires) : url;

  return {
    token,
    key,
    url,
    previewUrl,
    // 华南区域上传地址（七牛华南节点）
    uploadUrl: "https://up-z2.qiniup.com",
  };
}

/* ───── 服务端直传 ───── */

/**
 * 服务端把 Buffer 上传到七牛私有 Bucket（form 上传）。
 *
 * 用于服务端数据迁移/生成文件等场景（客户端上传走 generateUploadToken 直传）。
 *
 * @param buffer   文件内容
 * @param key      bucket 内完整路径（如 "system/seals/20260612/abcd1234.png"）
 * @param mimeType MIME 类型
 * @returns 持久化用相对路径 `/api/file/{key}`（与 generateUploadToken 出口一致）
 */
export async function uploadBufferToQiniu(
  buffer: Buffer,
  key: string,
  mimeType: string,
): Promise<{ key: string; url: string }> {
  if (!isQiniuConfigured(false)) {
    throw new Error("七牛云未配置：请在环境变量中设置 QINIU_ACCESS_KEY 和 QINIU_SECRET_KEY");
  }
  const putPolicy = new qiniu.rs.PutPolicy({
    scope: `${QINIU_BUCKET}:${key}`, // 指定 key，允许覆盖同名（幂等重跑）
    expires: 600,
  });
  const token = putPolicy.uploadToken(mac);
  const formUploader = new qiniu.form_up.FormUploader(config);
  const putExtra = new qiniu.form_up.PutExtra();
  putExtra.mimeType = mimeType;

  const { data, resp } = await formUploader.put(token, key, buffer, putExtra);
  if (resp.statusCode !== 200) {
    throw new Error(`七牛上传失败 (HTTP ${resp.statusCode}): ${JSON.stringify(data).slice(0, 200)}`);
  }
  return { key, url: `/api/file/${key}` };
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
  if (!isQiniuConfigured()) {
    throw new Error("七牛云未配置：无法生成签名 URL");
  }
  const deadline = Math.floor(Date.now() / 1000) + expires;
  return bucketManager.privateDownloadUrl(QINIU_CDN_URL, key, deadline);
}

/**
 * 把 HomeworkAttachment.fileUrl 转换为可被客户端直接消费的 URL。
 *
 * 数据库里存的是 `/api/file/{key}`（generateUploadToken 出口），但客户端
 * （小程序 InnerAudioContext / Image / Video，以及 PC 浏览器的 audio/video
 * Range 请求）需要直接可访问的绝对 URL。这里现签七牛 CDN 私有下载 URL，
 * 让客户端直连 CDN，性能/Range 都交给七牛处理。
 *
 * 兼容：
 * - 已经是 http(s) 完整 URL → 原样返回（历史 R2 数据或已签名）
 * - 七牛云未配置（本地无密钥）→ 原样返回相对路径，避免本地崩
 */
export function signAttachmentUrl(fileUrl: string, expires = 86400): string {
  if (!fileUrl) return fileUrl;
  if (/^https?:\/\//i.test(fileUrl)) return fileUrl;
  const match = fileUrl.match(/^\/api\/file\/(.+)$/);
  if (!match) return fileUrl;
  if (!isQiniuConfigured()) return fileUrl;
  return signPrivateUrl(match[1], expires);
}

/** 批量把 attachment 列表里的 fileUrl / annotatedFileUrl 全部转 CDN 签名 URL */
export function signAttachments<T extends { fileUrl: string; annotatedFileUrl?: string | null }>(
  list: T[],
  expires = 86400,
): T[] {
  return list.map((a) => ({
    ...a,
    fileUrl: signAttachmentUrl(a.fileUrl, expires),
    annotatedFileUrl: a.annotatedFileUrl
      ? signAttachmentUrl(a.annotatedFileUrl, expires)
      : a.annotatedFileUrl,
  }));
}

/**
 * 把富文本（Tiptap JSON / 普通文本 / HTML）中所有 `/api/file/{key}` 引用
 * 整体替换为七牛 CDN 签名 URL。用于 homework.content / 通知内容等场景。
 *
 * 用字符串正则而非 JSON 解析的原因：富文本里 URL 出现在 `attrs.src`、`marks[].attrs.href`、
 * markdown 链接、HTML <img src=> 等多种位置，正则替换天然通用且不依赖 schema。
 */
export function signContentUrls(content: string | null | undefined, expires = 86400): string | null | undefined {
  if (!content) return content;
  if (!isQiniuConfigured()) return content;
  return content.replace(/\/api\/file\/([A-Za-z0-9/_.\-]+)/g, (_m, key: string) => signPrivateUrl(key, expires));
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
