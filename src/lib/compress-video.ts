/**
 * 前端视频压缩 — 使用 FFmpeg.wasm（按需加载）
 * 将视频转码为 MP4 720p H.264 CRF28 + AAC 64kbps
 *
 * FFmpeg WASM 核心文件约 25MB，仅在需要时动态加载。
 * 使用 SharedArrayBuffer 需要页面设置 COOP/COEP 头（Cross-Origin-Isolation），
 * 如果不可用则回退到单线程模式。
 */

/** 压缩进度回调 */
export interface VideoCompressProgress {
  stage: "loading" | "compressing";
  /** 百分比 0-100 */
  percent: number;
  /** 预计剩余时间（秒），仅 compressing 阶段可用 */
  eta?: number;
}

/** 视频压缩阈值 */
export const VIDEO_COMPRESS_THRESHOLD = 10 * 1024 * 1024; // 10MB

/** FFmpeg 实例缓存（避免重复加载 25MB WASM） */
let ffmpegInstance: Awaited<ReturnType<typeof loadFFmpeg>> | null = null;

/**
 * 动态加载 FFmpeg WASM
 */
async function loadFFmpeg(onProgress?: (p: VideoCompressProgress) => void) {
  const { FFmpeg } = await import("@ffmpeg/ffmpeg");
  const ffmpeg = new FFmpeg();

  ffmpeg.on("progress", ({ progress }) => {
    onProgress?.({
      stage: "compressing",
      percent: Math.min(99, Math.round(progress * 100)),
    });
  });

  // 加载 WASM 核心（从 CDN 或本地）
  // unpkg CDN 在中国可能较慢，可以替换为自托管
  await ffmpeg.load({
    coreURL: "https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm/ffmpeg-core.js",
    wasmURL: "https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm/ffmpeg-core.wasm",
  });

  return ffmpeg;
}

/**
 * 压缩视频文件
 * @param file 原始视频文件
 * @param onProgress 进度回调
 * @returns 压缩后的 File 对象
 */
export async function compressVideo(
  file: File,
  onProgress?: (p: VideoCompressProgress) => void,
): Promise<File> {
  onProgress?.({ stage: "loading", percent: 0 });

  // 1. 加载或复用 FFmpeg 实例
  if (!ffmpegInstance) {
    ffmpegInstance = await loadFFmpeg(onProgress);
  }
  const ffmpeg = ffmpegInstance;

  onProgress?.({ stage: "loading", percent: 100 });
  onProgress?.({ stage: "compressing", percent: 0 });

  // 2. 写入输入文件
  const { fetchFile } = await import("@ffmpeg/util");
  const inputName = `input${getExtension(file.name)}`;
  const outputName = "output.mp4";

  await ffmpeg.writeFile(inputName, await fetchFile(file));

  // 3. 转码：720p H.264 CRF28 + AAC 64kbps
  await ffmpeg.exec([
    "-i", inputName,
    "-vf", "scale=-2:720",         // 高度 720p，宽度自动（保持偶数）
    "-c:v", "libx264",
    "-crf", "28",                  // 画质：28 为较高压缩比，画质仍可接受
    "-preset", "fast",             // 编码速度（WASM 下 fast 比 medium 快很多）
    "-c:a", "aac",
    "-b:a", "64k",                 // 音频 64kbps
    "-movflags", "+faststart",     // MP4 moov atom 前置，便于流式播放
    "-y",                          // 覆盖输出
    outputName,
  ]);

  // 4. 读取输出
  const outputData = await ffmpeg.readFile(outputName);

  // 5. 清理
  await ffmpeg.deleteFile(inputName);
  await ffmpeg.deleteFile(outputName);

  onProgress?.({ stage: "compressing", percent: 100 });

  // 6. 构建 File 对象
  const outputBuffer = outputData instanceof Uint8Array
    ? (outputData.buffer as ArrayBuffer)
    : new TextEncoder().encode(outputData as string).buffer;
  const blob = new Blob([outputBuffer], { type: "video/mp4" });
  const baseName = file.name.replace(/\.[^.]+$/, "");
  return new File([blob], `${baseName}.mp4`, { type: "video/mp4" });
}

/**
 * 检查浏览器是否支持 FFmpeg.wasm
 * SharedArrayBuffer 需要 Cross-Origin-Isolation（COOP+COEP headers）
 */
export function isVideoCompressionSupported(): boolean {
  return typeof SharedArrayBuffer !== "undefined";
}

/** 获取文件扩展名 */
function getExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot >= 0 ? filename.slice(dot) : ".mp4";
}
