/**
 * 前端文件上传工具 — 七牛云直传版本
 *
 * 架构：获取七牛 Token → XHR 直传到七牛云（不经过服务端中转）
 * - uploadImage: 图片压缩 + 直传
 * - uploadFile: 通用文件直传（支持进度）
 * - smartUpload: 根据文件类型自动选择压缩+上传方式
 */

import { compressImage } from "./compress-image";
import {
  compressAudio,
  AUDIO_COMPRESS_THRESHOLD,
  type CompressProgress,
} from "./compress-audio";

function isHeic(file: File): boolean {
  const t = (file.type || "").toLowerCase();
  if (t === "image/heic" || t === "image/heif") return true;
  const name = file.name.toLowerCase();
  return name.endsWith(".heic") || name.endsWith(".heif");
}

// heic2any 体积 ~1.3MB（含 libheif wasm），按需 dynamic import
// UMD/IIFE 包，webpack ESM interop 下 default 可能在 mod 本身或 mod.default，做兜底
type Heic2AnyFn = (opts: { blob: Blob; toType?: string; quality?: number }) => Promise<Blob | Blob[]>;
async function heicToJpeg(file: File): Promise<File> {
  const mod = await import("heic2any");
  const candidate = (mod as unknown as { default?: Heic2AnyFn }).default ?? (mod as unknown as Heic2AnyFn);
  if (typeof candidate !== "function") {
    throw new Error("heic2any 加载失败：导出非函数（请检查包版本兼容性）");
  }
  const out = await candidate({ blob: file, toType: "image/jpeg", quality: 0.9 });
  const blob = Array.isArray(out) ? out[0] : out;
  const newName = file.name.replace(/\.(heic|heif)$/i, ".jpg");
  return new File([blob], newName, { type: "image/jpeg" });
}

export interface UploadResult {
  key: string;
  url: string;
}

/** 上传进度回调参数 */
export interface UploadProgress {
  /** 百分比 0-100 */
  percent: number;
  /** 已上传字节数 */
  loaded: number;
  /** 总字节数 */
  total: number;
  /** 上传速度（字节/秒），首次回调时为 0 */
  speed: number;
  /** 当前阶段：compressing=压缩中，uploading=上传中 */
  stage?: "compressing" | "uploading";
}

/** 从服务端获取七牛云上传 Token */
async function fetchUploadToken(
  contentType: string,
  folder: string,
  fileSize?: number,
  signal?: AbortSignal,
): Promise<{ token: string; key: string; url: string; uploadUrl: string }> {
  const res = await fetch("/api/upload/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contentType, folder, fileSize }),
    signal,
  });
  if (!res.ok) throw new Error(`获取上传凭证失败 (HTTP ${res.status})`);
  const json = await res.json();
  if (!json.success) throw new Error(json.error?.message || "获取上传凭证失败");
  return json.data;
}

/**
 * 上传图片（自动 Canvas 压缩 + 直传七牛）
 */
export async function uploadImage(
  file: File,
  folder = "system/uploads",
  onProgress?: (p: UploadProgress) => void,
  signal?: AbortSignal,
): Promise<UploadResult> {
  // iPhone HEIC 浏览器不能解码，先转 JPEG（1-3s）→ Canvas 压缩
  let normalized = file;
  if (isHeic(file)) {
    onProgress?.({ percent: 5, loaded: 0, total: file.size, speed: 0, stage: "compressing" });
    normalized = await heicToJpeg(file);
    onProgress?.({ percent: 30, loaded: 0, total: normalized.size, speed: 0, stage: "compressing" });
  }
  const compressed = await compressImage(normalized);
  return qiniuDirectUpload(compressed, "image/jpeg", folder, onProgress, signal);
}

/**
 * 批量上传图片
 */
export async function uploadImages(
  files: File[],
  folder = "system/uploads",
  onProgress?: (completed: number, total: number) => void,
): Promise<UploadResult[]> {
  const results: UploadResult[] = [];
  for (let i = 0; i < files.length; i++) {
    const result = await uploadImage(files[i], folder);
    results.push(result);
    onProgress?.(i + 1, files.length);
  }
  return results;
}

/**
 * 通用文件上传（直传七牛，支持进度）
 */
export async function uploadFile(
  file: File,
  folder = "system/uploads",
  onProgress?: (p: UploadProgress) => void,
  signal?: AbortSignal,
): Promise<UploadResult> {
  return qiniuDirectUpload(file, file.type, folder, onProgress, signal);
}

/**
 * 智能上传：根据文件类型自动选择压缩+上传方式
 *   - 图片：Canvas 压缩
 *   - 音频 > 2MB：前端转码为 MP3 64kbps
 *   - 视频/其他：直接上传
 */
export async function smartUpload(
  file: File,
  folder = "system/uploads",
  onProgress?: (p: UploadProgress) => void,
  signal?: AbortSignal,
): Promise<UploadResult> {
  // 图片：Canvas 压缩后上传（HEIC 在 uploadImage 内部统一转 JPEG）
  if (isHeic(file) || file.type.startsWith("image/")) {
    return uploadImage(file, folder, onProgress, signal);
  }

  // 音频：大文件先压缩
  if (file.type.startsWith("audio/") && file.size > AUDIO_COMPRESS_THRESHOLD) {
    return compressAndUpload(file, folder, onProgress, signal);
  }

  // 视频/其他：直接上传
  onProgress?.({ percent: 0, loaded: 0, total: file.size, speed: 0, stage: "uploading" });
  return uploadFile(file, folder, (p) => {
    onProgress?.({ ...p, stage: "uploading" });
  }, signal);
}

/**
 * 音频压缩后上传（内部方法）
 */
async function compressAndUpload(
  file: File,
  folder: string,
  onProgress?: (p: UploadProgress) => void,
  signal?: AbortSignal,
): Promise<UploadResult> {
  if (signal?.aborted) throw new DOMException("上传已取消", "AbortError");

  // 阶段 1：音频压缩为 MP3 64kbps
  onProgress?.({
    percent: 0, loaded: 0, total: file.size, speed: 0, stage: "compressing",
  });

  const compressed = await compressAudio(file, (p: CompressProgress) => {
    onProgress?.({
      percent: p.percent,
      loaded: 0,
      total: file.size,
      speed: 0,
      stage: "compressing",
    });
  });

  if (signal?.aborted) throw new DOMException("上传已取消", "AbortError");

  // 阶段 2：上传压缩后的文件
  return qiniuDirectUpload(compressed, compressed.type || "audio/mpeg", folder, (p) => {
    onProgress?.({ ...p, stage: "uploading" });
  }, signal);
}

// ======================== 核心：七牛云直传 ========================

/**
 * 七牛云直传：获取 Token → XHR FormData POST 到七牛上传地址
 *
 * 七牛 FormData 上传协议：
 *   POST https://up-z2.qiniup.com
 *   multipart/form-data: { token, key, file }
 *   响应: returnBody JSON
 */
async function qiniuDirectUpload(
  file: File | Blob,
  contentType: string,
  folder: string,
  onProgress?: (p: UploadProgress) => void,
  signal?: AbortSignal,
): Promise<UploadResult> {
  // 1. 获取上传凭证
  const { token, key, url, uploadUrl } = await fetchUploadToken(
    contentType,
    folder,
    file.size,
    signal,
  );

  // 2. 构建 FormData
  const formData = new FormData();
  formData.append("token", token);
  formData.append("key", key);
  formData.append("file", file);

  // 3. XHR 上传（支持进度）
  await xhrUploadToQiniu(uploadUrl, formData, onProgress, signal);

  return { key, url };
}

/**
 * XHR 上传到七牛云（支持上传进度）
 * fetch API 不支持 upload progress，必须用 XHR
 */
function xhrUploadToQiniu(
  uploadUrl: string,
  formData: FormData,
  onProgress?: (p: UploadProgress) => void,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const startTime = Date.now();

    // 取消支持
    if (signal) {
      if (signal.aborted) {
        reject(new DOMException("上传已取消", "AbortError"));
        return;
      }
      signal.addEventListener("abort", () => {
        xhr.abort();
        reject(new DOMException("上传已取消", "AbortError"));
      });
    }

    // 上传进度
    xhr.upload.addEventListener("progress", (e) => {
      if (e.lengthComputable && onProgress) {
        const elapsed = (Date.now() - startTime) / 1000;
        onProgress({
          percent: Math.round((e.loaded / e.total) * 100),
          loaded: e.loaded,
          total: e.total,
          speed: elapsed > 0 ? e.loaded / elapsed : 0,
        });
      }
    });

    xhr.addEventListener("load", () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.({ percent: 100, loaded: 0, total: 0, speed: 0 });
        resolve();
      } else {
        reject(new Error(`上传失败 (HTTP ${xhr.status}): ${xhr.responseText.slice(0, 200)}`));
      }
    });

    xhr.addEventListener("error", () => reject(new Error("网络错误")));
    xhr.addEventListener("abort", () => reject(new DOMException("上传已取消", "AbortError")));

    xhr.open("POST", uploadUrl);
    // 注意：直传七牛不需要 withCredentials（不是同源请求）
    xhr.send(formData);
  });
}
