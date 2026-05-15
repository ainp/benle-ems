/**
 * 小程序文件上传工具 — 七牛云直传版本
 *
 * 架构：获取七牛 Token → Taro.uploadFile 直传到七牛云（不经过服务端中转）
 * - uploadFile: 通用文件上传（自动获取 token + 直传）
 * - chooseAndUploadImages: 选择图片 + 压缩 + 上传
 * - chooseAndUploadVideo: 选择视频 + 压缩 + 上传
 * - chooseAndUploadFile: 从聊天记录选择文件 + 上传
 */

import Taro from "@tarojs/taro";
import { getToken } from "./auth";

const BASE_URL = "https://ems.ben-le.cn";

export interface UploadResult {
  /** 七牛 bucket 内文件路径 */
  key: string;
  /** 相对路径 `/api/file/{key}`，提交给后端持久化到 DB（出口会重签） */
  url: string;
  /** 七牛 CDN 签名 URL，本地预览用（1 小时有效） */
  previewUrl: string;
}

export interface UploadProgress {
  percent: number;
  stage: "compressing" | "uploading";
  speed?: number;
  loaded?: number;
  total?: number;
}

/** 可取消的上传任务 */
export interface CancellableUpload {
  promise: Promise<UploadResult>;
  abort: () => void;
}

/** 常用扩展名 → MIME 映射 */
const MIME_MAP: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif",
  mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", wav: "audio/wav",
  mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm",
  pdf: "application/pdf",
};

/** 根据文件路径推断 MIME 类型 */
function getMimeType(filePath: string): string {
  const ext = filePath.split(".").pop()?.toLowerCase() || "";
  return MIME_MAP[ext] || "application/octet-stream";
}

// ======================== Token 获取 ========================

interface TokenResponse {
  token: string;
  key: string;
  url: string;
  previewUrl: string;
  uploadUrl: string;
}

/** 从服务端获取七牛云上传 Token */
async function fetchUploadToken(
  contentType: string,
  folder: string,
  fileSize?: number,
): Promise<TokenResponse> {
  const authToken = getToken();
  if (!authToken) throw new Error("未登录");

  const res = await Taro.request({
    url: `${BASE_URL}/api/wechat/mini/upload/token`,
    method: "POST",
    header: {
      Authorization: `Bearer ${authToken}`,
      "Content-Type": "application/json",
    },
    data: { contentType, folder, fileSize },
  });

  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new Error(`获取上传凭证失败 (HTTP ${res.statusCode})`);
  }

  const json = res.data as { success: boolean; data: TokenResponse; error?: { message: string } };
  if (!json.success) throw new Error(json.error?.message || "获取上传凭证失败");

  return json.data;
}

// ======================== 核心：七牛直传 ========================

/**
 * 上传文件到七牛云（自动获取 token + 直传）
 */
export async function uploadFile(
  filePath: string,
  folder = "homework/submission",
  onProgress?: (p: UploadProgress) => void,
): Promise<UploadResult> {
  const contentType = getMimeType(filePath);

  // 获取文件大小
  const fileInfo = await Taro.getFileInfo({ filePath });
  const fileSize = (fileInfo as unknown as { size: number }).size;

  // 获取七牛上传 Token
  const { token, key, url, previewUrl, uploadUrl } = await fetchUploadToken(contentType, folder, fileSize);

  // 直传到七牛
  await qiniuDirectUpload(filePath, token, key, uploadUrl, onProgress);

  return { key, url, previewUrl };
}

/**
 * 上传文件（可取消版本）
 */
export function uploadFileCancellable(
  filePath: string,
  folder = "homework/submission",
  onProgress?: (p: UploadProgress) => void,
): CancellableUpload {
  let aborted = false;
  let currentTask: Taro.UploadTask | null = null;

  const abort = () => {
    aborted = true;
    currentTask?.abort();
  };

  const promise = (async () => {
    if (aborted) throw new Error("cancelled");

    const contentType = getMimeType(filePath);
    const fileInfo = await Taro.getFileInfo({ filePath });
    const fileSize = (fileInfo as unknown as { size: number }).size;

    if (aborted) throw new Error("cancelled");

    const { token, key, url, previewUrl, uploadUrl } = await fetchUploadToken(contentType, folder, fileSize);

    if (aborted) throw new Error("cancelled");

    await qiniuDirectUpload(filePath, token, key, uploadUrl, onProgress, (task) => {
      currentTask = task;
    }, () => aborted);

    return { key, url, previewUrl };
  })();

  return { promise, abort };
}

/**
 * 七牛云直传：Taro.uploadFile 上传 FormData 到七牛
 *
 * 七牛 FormData 上传协议：
 *   POST https://up-z2.qiniup.com
 *   multipart/form-data: { token, key, file }
 */
function qiniuDirectUpload(
  filePath: string,
  token: string,
  key: string,
  uploadUrl: string,
  onProgress?: (p: UploadProgress) => void,
  onTask?: (task: Taro.UploadTask) => void,
  isAborted?: () => boolean,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const task = Taro.uploadFile({
      url: uploadUrl,
      filePath,
      name: "file",
      formData: { token, key },
      success: (res) => {
        if (isAborted?.()) { reject(new Error("cancelled")); return; }
        if (res.statusCode >= 200 && res.statusCode < 300) {
          onProgress?.({ percent: 100, stage: "uploading" });
          resolve();
        } else {
          reject(new Error(`上传失败 (HTTP ${res.statusCode}): ${String(res.data).slice(0, 200)}`));
        }
      },
      fail: (err) => {
        if (isAborted?.() || err.errMsg?.includes("abort")) {
          reject(new Error("cancelled"));
        } else {
          reject(new Error(err.errMsg || "上传失败"));
        }
      },
    });

    onTask?.(task);

    task.progress?.((res) => {
      onProgress?.({
        percent: res.progress,
        stage: "uploading",
        loaded: res.totalBytesSent,
        total: res.totalBytesExpectedToSend,
      });
    });
  });
}

// ======================== 图片选择+压缩+上传 ========================

export interface ChooseImageResult {
  tempFilePaths: string[];
}

/**
 * 选择图片（拍照/相册）+ 系统压缩 + 上传
 */
export async function chooseAndUploadImages(
  count = 9,
  folder = "homework/submission",
  onProgress?: (completed: number, total: number) => void,
): Promise<UploadResult[]> {
  const res = await Taro.chooseMedia({
    count,
    mediaType: ["image"],
    sourceType: ["album", "camera"],
    sizeType: ["compressed"],
  });

  const results: UploadResult[] = [];
  for (let i = 0; i < res.tempFiles.length; i++) {
    const compressed = await Taro.compressImage({
      src: res.tempFiles[i].tempFilePath,
      quality: 80,
    });
    const result = await uploadFile(compressed.tempFilePath, folder);
    results.push(result);
    onProgress?.(i + 1, res.tempFiles.length);
  }
  return results;
}

// ======================== 录音+上传 ========================

/** 启动录音（低码率 MP3） */
export function createRecorder(): Taro.RecorderManager {
  return Taro.getRecorderManager();
}

/** 录音参数（低码率） */
export const RECORDER_OPTIONS: Taro.RecorderManager.StartOption = {
  format: "mp3",
  sampleRate: 22050,
  numberOfChannels: 1,
  encodeBitRate: 48000,
};

// ======================== 视频选择+压缩+上传 ========================

/**
 * 选择视频（录像/相册）+ 系统压缩 + 上传
 */
export async function chooseAndUploadVideo(
  folder = "homework/submission",
  onProgress?: (p: UploadProgress) => void,
): Promise<UploadResult> {
  const res = await Taro.chooseMedia({
    count: 1,
    mediaType: ["video"],
    sourceType: ["album", "camera"],
    maxDuration: 300,
  });

  const videoFile = res.tempFiles[0];

  // 额外压缩（medium 质量，540p）
  onProgress?.({ percent: 0, stage: "compressing" });
  let compressedPath = videoFile.tempFilePath;
  try {
    const compressed = await (Taro.compressVideo as unknown as (opt: {
      src: string; quality: string; resolution: number;
    }) => Promise<{ tempFilePath: string }>)({
      src: videoFile.tempFilePath,
      quality: "medium",
      resolution: 540,
    });
    compressedPath = compressed.tempFilePath;
    onProgress?.({ percent: 100, stage: "compressing" });
  } catch {
    console.warn("[upload] 视频压缩失败，使用原文件");
  }

  return uploadFile(compressedPath, folder, onProgress);
}

// ======================== 文件选择+上传 ========================

/**
 * 从聊天记录选择文件上传（音频/视频/文件）
 */
export async function chooseAndUploadFile(
  type: "audio" | "video" | "file" = "file",
  folder = "homework/submission",
  onProgress?: (p: UploadProgress) => void,
): Promise<UploadResult & { fileName: string }> {
  const extension = type === "audio"
    ? ["mp3", "m4a", "aac", "wav"]
    : type === "video"
    ? ["mp4", "mov"]
    : undefined;

  const res = await Taro.chooseMessageFile({
    count: 1,
    type: (type === "file" ? "all" : type) as "all" | "video" | "image" | "file",
    extension,
  });

  const file = res.tempFiles[0];
  const result = await uploadFile(file.path, folder, onProgress);
  return { ...result, fileName: file.name };
}
