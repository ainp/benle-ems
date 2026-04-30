/**
 * 前端音频压缩 — 使用 Web Audio API 解码 + lamejs MP3 编码
 * 将音频文件转码为 MP3 64kbps mono 22050Hz
 */

/** 压缩进度回调 */
export interface CompressProgress {
  /** 当前阶段 */
  stage: "decoding" | "encoding";
  /** 百分比 0-100 */
  percent: number;
}

/** 音频压缩阈值：仅压缩大于此值的文件 */
export const AUDIO_COMPRESS_THRESHOLD = 2 * 1024 * 1024; // 2MB

/**
 * 压缩音频文件为 MP3 64kbps mono
 * @param file 原始音频文件
 * @param onProgress 进度回调
 * @returns 压缩后的 File 对象
 */
export async function compressAudio(
  file: File,
  onProgress?: (p: CompressProgress) => void,
): Promise<File> {
  onProgress?.({ stage: "decoding", percent: 0 });

  // 1. 读取文件为 ArrayBuffer
  const arrayBuffer = await file.arrayBuffer();

  // 2. 使用 Web Audio API 解码
  const audioCtx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
  let audioBuffer: AudioBuffer;
  try {
    audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
  } finally {
    await audioCtx.close();
  }

  onProgress?.({ stage: "decoding", percent: 100 });
  onProgress?.({ stage: "encoding", percent: 0 });

  // 3. 重采样到 22050Hz mono
  const targetSampleRate = 22050;
  const monoData = resampleToMono(audioBuffer, targetSampleRate);

  // 4. 使用 @breezystack/lamejs 编码为 MP3（原版 lamejs@1.2.1 有 MPEGMode ESM 兼容 bug）
  const { Mp3Encoder } = await import("@breezystack/lamejs");
  const encoder = new Mp3Encoder(1, targetSampleRate, 64);

  const mp3Chunks: Uint8Array[] = [];
  const blockSize = 1152; // MP3 帧大小
  const totalBlocks = Math.ceil(monoData.length / blockSize);

  for (let i = 0; i < monoData.length; i += blockSize) {
    const chunk = monoData.subarray(i, i + blockSize);
    const mp3buf = encoder.encodeBuffer(chunk);
    if (mp3buf.length > 0) {
      mp3Chunks.push(mp3buf);
    }

    // 进度回调（每 50 个 block 报告一次，避免过于频繁）
    if (i % (blockSize * 50) === 0) {
      const blockIndex = Math.floor(i / blockSize);
      onProgress?.({ stage: "encoding", percent: Math.round((blockIndex / totalBlocks) * 100) });
    }
  }

  const flushBuf = encoder.flush();
  if (flushBuf.length > 0) {
    mp3Chunks.push(flushBuf);
  }

  onProgress?.({ stage: "encoding", percent: 100 });

  // 5. 合并为 Blob → File
  const mp3Blob = new Blob(mp3Chunks.map(c => c.buffer as ArrayBuffer), { type: "audio/mpeg" });
  const baseName = file.name.replace(/\.[^.]+$/, "");
  return new File([mp3Blob], `${baseName}.mp3`, { type: "audio/mpeg" });
}

/**
 * 将 AudioBuffer 重采样为目标采样率的单声道 Int16Array
 */
function resampleToMono(buffer: AudioBuffer, targetRate: number): Int16Array {
  // 取第一个声道（或混合多声道）
  let channelData: Float32Array;
  if (buffer.numberOfChannels === 1) {
    channelData = buffer.getChannelData(0);
  } else {
    // 混合所有声道为 mono
    channelData = new Float32Array(buffer.length);
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
      const chData = buffer.getChannelData(ch);
      for (let i = 0; i < buffer.length; i++) {
        channelData[i] += chData[i];
      }
    }
    const scale = 1 / buffer.numberOfChannels;
    for (let i = 0; i < channelData.length; i++) {
      channelData[i] *= scale;
    }
  }

  // 线性插值重采样
  const ratio = buffer.sampleRate / targetRate;
  const outputLen = Math.ceil(channelData.length / ratio);
  const output = new Int16Array(outputLen);

  for (let i = 0; i < outputLen; i++) {
    const srcIndex = i * ratio;
    const srcFloor = Math.floor(srcIndex);
    const srcCeil = Math.min(srcFloor + 1, channelData.length - 1);
    const frac = srcIndex - srcFloor;

    // 线性插值
    const sample = channelData[srcFloor] * (1 - frac) + channelData[srcCeil] * frac;

    // Float32 [-1, 1] → Int16 [-32768, 32767]
    output[i] = Math.max(-32768, Math.min(32767, Math.round(sample * 32767)));
  }

  return output;
}
