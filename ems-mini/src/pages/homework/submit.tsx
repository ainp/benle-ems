/**
 * 提交作业 — 家长拍照上传图片 + 音频 + 视频
 * 支持压缩、进度条、随时取消
 */

import { useState, useRef, useCallback } from "react";
import { View, Text, Image, Video } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { request } from "../../utils/request";
import { authReady, getToken } from "../../utils/auth";
import {
  uploadFileCancellable,
  chooseAndUploadVideo,
  chooseAndUploadFile,
  createRecorder,
  RECORDER_OPTIONS,
  type UploadProgress,
  type CancellableUpload,
} from "../../utils/upload";
import "./submit.scss";

interface HomeworkBrief {
  id: string;
  title: string;
  requireImage: boolean;
  requireAudio: boolean;
  requireVideo: boolean;
}

interface AttachmentItem {
  localId: string;
  type: "image" | "audio" | "video";
  fileName: string;
  fileKey: string;
  /** 相对路径，提交给后端持久化（出口由 service 重签 CDN URL） */
  fileUrl: string;
  /** 七牛 CDN 签名 URL，本地预览用 */
  previewUrl: string;
  fileSize: number;
  mimeType: string;
  duration?: number;
}

/** 上传任务（进度面板用） */
interface UploadTask {
  id: string;
  fileName: string;
  fileType: "image" | "audio" | "video";
  percent: number;
  speed: number;
  loaded: number;
  total: number;
  status: "uploading" | "done" | "error" | "cancelled";
  stage: "compressing" | "uploading";
  error?: string;
}

export default function HomeworkSubmitPage() {
  const [homework, setHomework] = useState<HomeworkBrief | null>(null);
  const [homeworkId, setHomeworkId] = useState("");
  const [studentId, setStudentId] = useState("");
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [uploadTasks, setUploadTasks] = useState<UploadTask[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordingTime, setRecordingTime] = useState(0);

  const recorderRef = useRef<Taro.RecorderManager | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // 存储可取消上传的 abort 函数
  const abortMapRef = useRef<Map<string, () => void>>(new Map());
  // 视频压缩取消标志
  const videoCancelRef = useRef<Set<string>>(new Set());

  const hasActiveUploads = uploadTasks.some((t) => t.status === "uploading");

  // 加载作业基本信息
  const loadData = useCallback(async () => {
    await authReady;
    if (!getToken()) {
      Taro.redirectTo({ url: "/pages/login/index" });
      return;
    }
    const instance = Taro.getCurrentInstance();
    const hid = instance?.router?.params?.homeworkId || homeworkId;
    const sid = instance?.router?.params?.studentId || studentId;
    if (!hid || !sid) return;
    setHomeworkId(hid);
    setStudentId(sid);

    const res = await request<HomeworkBrief>({
      url: `/api/wechat/mini/homeworks/${hid}/student/${sid}`,
    });
    if (res.success) setHomework(res.data);
  }, [homeworkId, studentId]);

  useDidShow(() => { loadData(); });

  // ==================== 任务管理 ====================

  function addTask(task: UploadTask) {
    setUploadTasks((prev) => [...prev, task]);
  }

  function updateTask(id: string, patch: Partial<UploadTask>) {
    setUploadTasks((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }

  function removeTask(id: string) {
    setUploadTasks((prev) => prev.filter((t) => t.id !== id));
    abortMapRef.current.delete(id);
    videoCancelRef.current.delete(id);
  }

  function cancelTask(id: string) {
    // 中断上传
    const abortFn = abortMapRef.current.get(id);
    if (abortFn) abortFn();
    // 标记视频压缩取消
    videoCancelRef.current.add(id);
    updateTask(id, { status: "cancelled" });
  }

  // ==================== 图片 ====================

  async function handleAddImages() {
    const currentCount = attachments.filter((a) => a.type === "image").length;
    const maxCount = 9 - currentCount;
    if (maxCount <= 0) {
      Taro.showToast({ title: "最多上传9张图片", icon: "none" });
      return;
    }

    let res: Taro.chooseMedia.SuccessCallbackResult;
    try {
      res = await Taro.chooseMedia({
        count: maxCount,
        mediaType: ["image"],
        sourceType: ["album", "camera"],
        sizeType: ["compressed"],
      });
    } catch (e) {
      const msg = (e as { errMsg?: string })?.errMsg || String(e);
      if (msg.includes("cancel")) return;
      console.error("[chooseMedia image]", msg);
      Taro.showModal({ title: "选择图片失败", content: msg, showCancel: false });
      return;
    }

    // 逐张压缩+上传，每张独立任务
    for (let i = 0; i < res.tempFiles.length; i++) {
      const file = res.tempFiles[i];
      const taskId = `img_${Date.now()}_${i}`;
      const fileName = `图片${currentCount + i + 1}.jpg`;

      addTask({
        id: taskId,
        fileName,
        fileType: "image",
        percent: 0,
        speed: 0,
        loaded: 0,
        total: 0,
        status: "uploading",
        stage: "compressing",
      });

      // 异步处理每张图片
      processImage(taskId, file.tempFilePath, fileName);
    }
  }

  async function processImage(taskId: string, tempPath: string, fileName: string) {
    try {
      // 1. 压缩（Canvas 级别：quality 80）
      updateTask(taskId, { stage: "compressing", percent: 0 });
      const compressed = await Taro.compressImage({
        src: tempPath,
        quality: 80,
      });

      // 2. 可取消上传
      const cancellable = uploadFileCancellable(
        compressed.tempFilePath,
        "homework/submission",
        (p) => {
          updateTask(taskId, {
            percent: p.percent,
            speed: p.speed || 0,
            loaded: p.loaded || 0,
            total: p.total || 0,
            stage: "uploading",
          });
        },
      );
      abortMapRef.current.set(taskId, cancellable.abort);

      const result = await cancellable.promise;
      updateTask(taskId, { status: "done", percent: 100 });

      // 添加到附件列表
      setAttachments((prev) => [...prev, {
        localId: taskId,
        type: "image",
        fileName,
        fileKey: result.key,
        fileUrl: result.url,
        previewUrl: result.previewUrl,
        fileSize: 0,
        mimeType: "image/jpeg",
      }]);

      // 1.5 秒后自动移除进度条
      setTimeout(() => removeTask(taskId), 1500);
    } catch (e) {
      const msg = (e as Error).message;
      if (msg?.includes("cancel") || msg?.includes("abort")) {
        updateTask(taskId, { status: "cancelled" });
      } else {
        updateTask(taskId, { status: "error", error: msg || "上传失败" });
      }
    }
  }

  // ==================== 音频录制 ====================

  async function handleStartRecording() {
    // 先请求录音权限
    try {
      await Taro.authorize({ scope: "scope.record" });
    } catch {
      Taro.showModal({
        title: "需要录音权限",
        content: "请在设置中允许录音权限",
        confirmText: "去设置",
        success: (res) => { if (res.confirm) Taro.openSetting(); },
      });
      return;
    }

    if (!recorderRef.current) {
      const recorder = createRecorder();

      recorder.onStop((res) => {
        setRecording(false);
        if (timerRef.current) {
          clearInterval(timerRef.current);
          timerRef.current = null;
        }

        const duration = recordingTime;
        if (duration < 1) {
          Taro.showToast({ title: "录音时间太短", icon: "none" });
          return;
        }
        uploadRecording(res.tempFilePath, duration);
      });

      recorder.onError(() => {
        setRecording(false);
        if (timerRef.current) {
          clearInterval(timerRef.current);
          timerRef.current = null;
        }
        Taro.showToast({ title: "录音失败", icon: "none" });
      });

      recorderRef.current = recorder;
    }

    setRecordingTime(0);
    setRecording(true);
    recorderRef.current.start(RECORDER_OPTIONS);

    const start = Date.now();
    timerRef.current = setInterval(() => {
      setRecordingTime(Math.floor((Date.now() - start) / 1000));
    }, 500);
  }

  function handleStopRecording() {
    recorderRef.current?.stop();
  }

  async function uploadRecording(tempFilePath: string, duration: number) {
    const taskId = `audio_${Date.now()}`;
    const fileName = `录音_${formatDuration(duration)}.mp3`;

    addTask({
      id: taskId,
      fileName,
      fileType: "audio",
      percent: 0,
      speed: 0,
      loaded: 0,
      total: 0,
      status: "uploading",
      stage: "uploading",
    });

    try {
      const cancellable = uploadFileCancellable(
        tempFilePath,
        "homework/submission",
        (p) => {
          updateTask(taskId, {
            percent: p.percent,
            speed: p.speed || 0,
            loaded: p.loaded || 0,
            total: p.total || 0,
            stage: "uploading",
          });
        },
      );
      abortMapRef.current.set(taskId, cancellable.abort);

      const result = await cancellable.promise;
      updateTask(taskId, { status: "done", percent: 100 });

      setAttachments((prev) => [...prev, {
        localId: taskId,
        type: "audio",
        fileName,
        fileKey: result.key,
        fileUrl: result.url,
        previewUrl: result.previewUrl,
        fileSize: 0,
        mimeType: "audio/mpeg",
        duration,
      }]);

      setTimeout(() => removeTask(taskId), 1500);
    } catch (e) {
      const msg = (e as Error).message;
      if (msg?.includes("cancel") || msg?.includes("abort")) {
        updateTask(taskId, { status: "cancelled" });
      } else {
        updateTask(taskId, { status: "error", error: msg || "上传失败" });
      }
    }
  }

  // 添加音频（弹出来源菜单：录音/从相册选择/从微信聊天选择）
  async function handleAddAudio() {
    try {
      const menuRes = await Taro.showActionSheet({
        itemList: ["录音", "从相册选择", "从微信聊天选择"],
      });
      if (menuRes.tapIndex === 0) {
        handleStartRecording();
      } else if (menuRes.tapIndex === 1) {
        return handleChooseAudioFromAlbum();
      } else if (menuRes.tapIndex === 2) {
        return handleChooseAudioFromChat();
      }
    } catch { /* 用户取消 */ }
  }

  // 从相册选择音频（通过 chooseMedia 选择视频中的音频，微信不直接支持音频相册）
  // 实际使用 chooseMessageFile 因为微信相册不包含纯音频
  async function handleChooseAudioFromAlbum() {
    const taskId = `audio_file_${Date.now()}`;
    try {
      const res = await Taro.chooseMessageFile({
        count: 1,
        type: "file" as "all" | "video" | "image" | "file",
        extension: ["mp3", "m4a", "aac", "wav", "wma", "flac", "ogg"],
      });
      const file = res.tempFiles[0];
      const fileName = file.name;

      addTask({
        id: taskId, fileName, fileType: "audio",
        percent: 0, speed: 0, loaded: 0, total: 0,
        status: "uploading", stage: "uploading",
      });

      const cancellable = uploadFileCancellable(
        file.path, "homework/submission",
        (p) => { updateTask(taskId, { percent: p.percent, speed: p.speed || 0, loaded: p.loaded || 0, total: p.total || 0, stage: "uploading" }); },
      );
      abortMapRef.current.set(taskId, cancellable.abort);
      const result = await cancellable.promise;
      updateTask(taskId, { status: "done", percent: 100 });
      setAttachments((prev) => [...prev, { localId: taskId, type: "audio", fileName, fileKey: result.key, fileUrl: result.url, previewUrl: result.previewUrl, fileSize: 0, mimeType: "audio/mpeg" }]);
      setTimeout(() => removeTask(taskId), 1500);
    } catch (e) {
      const msg = (e as Error).message;
      if (msg?.includes("cancel") || msg?.includes("choose")) return;
      if (msg?.includes("abort")) { updateTask(taskId, { status: "cancelled" }); }
      else { updateTask(taskId, { status: "error", error: msg || "上传失败" }); }
    }
  }

  // 从微信聊天记录选择音频
  async function handleChooseAudioFromChat() {
    const taskId = `audio_file_${Date.now()}`;

    try {
      const res = await Taro.chooseMessageFile({
        count: 1,
        type: "file" as "all" | "video" | "image" | "file",
        extension: ["mp3", "m4a", "aac", "wav", "wma", "flac", "ogg"],
      });

      const file = res.tempFiles[0];
      const fileName = file.name;

      addTask({
        id: taskId,
        fileName,
        fileType: "audio",
        percent: 0,
        speed: 0,
        loaded: 0,
        total: 0,
        status: "uploading",
        stage: "uploading",
      });

      const cancellable = uploadFileCancellable(
        file.path,
        "homework/submission",
        (p) => {
          updateTask(taskId, {
            percent: p.percent,
            speed: p.speed || 0,
            loaded: p.loaded || 0,
            total: p.total || 0,
            stage: "uploading",
          });
        },
      );
      abortMapRef.current.set(taskId, cancellable.abort);

      const result = await cancellable.promise;
      updateTask(taskId, { status: "done", percent: 100 });

      setAttachments((prev) => [...prev, {
        localId: taskId,
        type: "audio",
        fileName,
        fileKey: result.key,
        fileUrl: result.url,
        previewUrl: result.previewUrl,
        fileSize: 0,
        mimeType: "audio/mpeg",
      }]);

      setTimeout(() => removeTask(taskId), 1500);
    } catch (e) {
      const msg = (e as Error).message;
      if (msg?.includes("cancel") || msg?.includes("choose")) return;
      if (msg?.includes("abort")) {
        updateTask(taskId, { status: "cancelled" });
      } else {
        updateTask(taskId, { status: "error", error: msg || "上传失败" });
      }
    }
  }

  // ==================== 视频 ====================

  async function handleAddVideo() {
    // 弹出来源菜单：拍摄 / 相册 / 微信聊天
    let sourceIndex: number;
    try {
      const menuRes = await Taro.showActionSheet({
        itemList: ["拍摄视频", "从相册选择", "从微信聊天选择"],
      });
      sourceIndex = menuRes.tapIndex;
    } catch { return; } // 用户取消

    const taskId = `video_${Date.now()}`;

    let filePath: string;
    let fileName = `视频${attachments.filter((a) => a.type === "video").length + 1}.mp4`;

    if (sourceIndex <= 1) {
      // 拍摄或相册
      let res: Taro.chooseMedia.SuccessCallbackResult;
      try {
        res = await Taro.chooseMedia({
          count: 1,
          mediaType: ["video"],
          sourceType: sourceIndex === 0 ? ["camera"] : ["album"],
          maxDuration: 300,
        });
      } catch (e) {
        const msg = (e as { errMsg?: string })?.errMsg || String(e);
        if (msg.includes("cancel")) return;
        console.error("[chooseMedia video]", msg);
        Taro.showModal({ title: "选择视频失败", content: msg, showCancel: false });
        return;
      }
      filePath = res.tempFiles[0].tempFilePath;
    } else {
      // 从微信聊天记录选择
      try {
        const msgRes = await Taro.chooseMessageFile({
          count: 1,
          type: "video" as "all" | "video" | "image" | "file",
          extension: ["mp4", "mov", "avi", "mkv", "webm"],
        });
        filePath = msgRes.tempFiles[0].path;
        fileName = msgRes.tempFiles[0].name;
      } catch (e) {
        const msg = (e as { errMsg?: string })?.errMsg || String(e);
        if (msg.includes("cancel")) return;
        Taro.showToast({ title: `选择视频失败: ${msg}`, icon: "none" });
        return;
      }
    }

    addTask({
      id: taskId,
      fileName,
      fileType: "video",
      percent: 0,
      speed: 0,
      loaded: 0,
      total: 0,
      status: "uploading",
      stage: "compressing",
    });

    try {
      // 1. 压缩视频（微信原生）
      let compressedPath = filePath;
      try {
        if (videoCancelRef.current.has(taskId)) throw new Error("cancelled");
        const compressed = await (Taro.compressVideo as unknown as (opt: {
          src: string; quality: string; resolution: number;
        }) => Promise<{ tempFilePath: string }>)({
          src: filePath,
          quality: "medium",
          resolution: 540,
        });
        compressedPath = compressed.tempFilePath;
        updateTask(taskId, { stage: "compressing", percent: 100 });
      } catch (e) {
        if ((e as Error).message?.includes("cancel")) throw e;
        // 压缩失败（部分机型不支持），使用原文件
        console.warn("[upload] 视频压缩失败，使用原文件");
      }

      if (videoCancelRef.current.has(taskId)) throw new Error("cancelled");

      // 2. 可取消上传
      const cancellable = uploadFileCancellable(
        compressedPath,
        "homework/submission",
        (p) => {
          updateTask(taskId, {
            percent: p.percent,
            speed: p.speed || 0,
            loaded: p.loaded || 0,
            total: p.total || 0,
            stage: "uploading",
          });
        },
      );
      abortMapRef.current.set(taskId, cancellable.abort);

      const result = await cancellable.promise;
      updateTask(taskId, { status: "done", percent: 100 });

      setAttachments((prev) => [...prev, {
        localId: taskId,
        type: "video",
        fileName,
        fileKey: result.key,
        fileUrl: result.url,
        previewUrl: result.previewUrl,
        fileSize: 0,
        mimeType: "video/mp4",
      }]);

      setTimeout(() => removeTask(taskId), 1500);
    } catch (e) {
      const msg = (e as Error).message;
      if (msg?.includes("cancel") || msg?.includes("abort")) {
        updateTask(taskId, { status: "cancelled" });
      } else {
        updateTask(taskId, { status: "error", error: msg || "上传失败" });
      }
    }
  }

  // ==================== 删除附件 ====================

  function handleRemoveAttachment(localId: string) {
    setAttachments((prev) => prev.filter((a) => a.localId !== localId));
  }

  // ==================== 提交 ====================

  async function handleSubmit() {
    if (homework?.requireImage && !attachments.some((a) => a.type === "image")) {
      Taro.showToast({ title: "请上传图片", icon: "none" });
      return;
    }
    if (homework?.requireAudio && !attachments.some((a) => a.type === "audio")) {
      Taro.showToast({ title: "请上传音频", icon: "none" });
      return;
    }
    if (homework?.requireVideo && !attachments.some((a) => a.type === "video")) {
      Taro.showToast({ title: "请上传视频", icon: "none" });
      return;
    }
    if (attachments.length === 0) {
      Taro.showToast({ title: "请至少上传一个附件", icon: "none" });
      return;
    }

    setSubmitting(true);
    try {
      const res = await request({
        url: `/api/wechat/mini/homeworks/${homeworkId}/student/${studentId}`,
        method: "POST",
        data: {
          attachments: attachments.map((a, i) => ({
            type: a.type,
            fileName: a.fileName,
            fileKey: a.fileKey,
            fileUrl: a.fileUrl,
            fileSize: a.fileSize,
            mimeType: a.mimeType,
            duration: a.duration,
            sort: i,
          })),
        },
      });

      if (res.success) {
        Taro.showToast({ title: "提交成功", icon: "success" });
        setTimeout(() => Taro.navigateBack(), 1500);
      } else {
        Taro.showToast({ title: res.error?.message || "提交失败", icon: "none" });
      }
    } catch {
      Taro.showToast({ title: "提交失败", icon: "none" });
    } finally {
      setSubmitting(false);
    }
  }

  // ==================== 工具函数 ====================

  function formatDuration(seconds: number): string {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  }

  function formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function formatSpeed(bytesPerSec: number): string {
    if (bytesPerSec <= 0) return "";
    if (bytesPerSec < 1024) return `${Math.round(bytesPerSec)} B/s`;
    if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
    return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
  }

  // ==================== 渲染 ====================

  if (!homework) {
    return (
      <View className="homework-submit">
        <View className="empty-state"><Text>加载中...</Text></View>
      </View>
    );
  }

  const images = attachments.filter((a) => a.type === "image");
  const audios = attachments.filter((a) => a.type === "audio");
  const videos = attachments.filter((a) => a.type === "video");
  const requirements = [
    homework.requireImage && "图片",
    homework.requireAudio && "音频",
    homework.requireVideo && "视频",
  ].filter(Boolean);
  const busy = submitting || hasActiveUploads;

  return (
    <View className="homework-submit">
      {/* 作业标题 */}
      <View className="section header-section">
        <Text className="hw-title">{homework.title}</Text>
        {requirements.length > 0 && (
          <Text className="hw-requirements">
            提交要求：{requirements.join("、")}
          </Text>
        )}
      </View>

      {/* 图片上传 */}
      <View className="section">
        <Text className="section-title">
          图片{homework.requireImage ? " *" : ""}
          <Text className="section-hint">（最多9张，自动压缩）</Text>
        </Text>
        <View className="image-grid">
          {images.map((img) => (
            <View key={img.localId} className="image-item">
              <Image src={img.previewUrl} className="image-thumb" mode="aspectFill" />
              <View
                className="remove-btn"
                onClick={() => handleRemoveAttachment(img.localId)}
              >
                <Text className="remove-icon">×</Text>
              </View>
            </View>
          ))}
          {images.length < 9 && (
            <View className="image-add" onClick={handleAddImages}>
              <Text className="add-icon">+</Text>
              <Text className="add-label">添加图片</Text>
            </View>
          )}
        </View>
      </View>

      {/* 音频 */}
      <View className="section">
        <Text className="section-title">
          音频{homework.requireAudio ? " *" : ""}
        </Text>
        {audios.map((a) => (
          <View key={a.localId} className="audio-item">
            <Text className="audio-icon">🎵</Text>
            <Text className="audio-name">{a.fileName}</Text>
            {a.duration != null && a.duration > 0 && (
              <Text className="audio-duration">{formatDuration(a.duration)}</Text>
            )}
            <View
              className="remove-btn-inline"
              onClick={() => handleRemoveAttachment(a.localId)}
            >
              <Text className="remove-icon-small">×</Text>
            </View>
          </View>
        ))}
        {recording ? (
          <View className="recording-bar">
            <View className="recording-indicator" />
            <Text className="recording-time">
              录音中 {formatDuration(recordingTime)}
            </Text>
            <View className="stop-btn" onClick={handleStopRecording}>
              <Text className="stop-text">停止</Text>
            </View>
          </View>
        ) : (
          <View className="action-btn" onClick={handleAddAudio}>
            <Text className="action-icon">🎵</Text>
            <Text className="action-label">添加音频</Text>
          </View>
        )}
      </View>

      {/* 视频 */}
      <View className="section">
        <Text className="section-title">
          视频{homework.requireVideo ? " *" : ""}
          <Text className="section-hint">（自动压缩）</Text>
        </Text>
        {videos.map((v) => (
          <View key={v.localId} className="video-item">
            <Video src={v.previewUrl} className="video-preview" />
            <View
              className="video-remove"
              onClick={() => handleRemoveAttachment(v.localId)}
            >
              <Text className="remove-icon-small">×</Text>
            </View>
          </View>
        ))}
        {videos.length < 3 && (
          <View className="action-btn" onClick={handleAddVideo}>
            <Text className="action-icon">📹</Text>
            <Text className="action-label">添加视频</Text>
          </View>
        )}
      </View>

      {/* 上传进度面板 */}
      {uploadTasks.length > 0 && (
        <View className="section upload-panel">
          <Text className="section-title">上传进度</Text>
          {uploadTasks.map((task) => (
            <View key={task.id} className="upload-task">
              <View className="task-header">
                <Text className="task-icon">
                  {task.fileType === "image" ? "🖼" : task.fileType === "audio" ? "🎵" : "🎬"}
                </Text>
                <Text className="task-name">{task.fileName}</Text>
                {task.status === "uploading" && task.stage === "compressing" && (
                  <Text className="task-stage">压缩中</Text>
                )}
                {task.status === "uploading" && task.stage === "uploading" && (
                  <Text className="task-percent">{task.percent}%</Text>
                )}
                {task.status === "done" && (
                  <Text className="task-done">完成</Text>
                )}
                {task.status === "cancelled" && (
                  <Text className="task-cancelled">已取消</Text>
                )}
                {task.status === "error" && (
                  <Text className="task-error">{task.error || "失败"}</Text>
                )}
                {/* 取消/移除按钮 */}
                {task.status === "uploading" && (
                  <View className="task-cancel" onClick={() => cancelTask(task.id)}>
                    <Text className="cancel-icon">×</Text>
                  </View>
                )}
                {(task.status === "cancelled" || task.status === "error") && (
                  <View className="task-cancel" onClick={() => removeTask(task.id)}>
                    <Text className="cancel-icon">×</Text>
                  </View>
                )}
              </View>
              {/* 进度条 */}
              {task.status === "uploading" && (
                <View className="task-progress-wrap">
                  <View className="task-progress-bar">
                    <View
                      className="task-progress-fill"
                      style={{ width: `${task.stage === "compressing" ? 0 : task.percent}%` }}
                    />
                  </View>
                  {task.stage === "uploading" && task.speed > 0 && (
                    <Text className="task-speed">
                      {formatSpeed(task.speed)}
                      {task.total > 0 && ` · ${formatSize(task.loaded)}/${formatSize(task.total)}`}
                    </Text>
                  )}
                </View>
              )}
            </View>
          ))}
        </View>
      )}

      {/* 提交按钮 */}
      <View className="bottom-action">
        <View
          className={`submit-btn ${busy ? "disabled" : ""}`}
          onClick={busy ? undefined : handleSubmit}
        >
          <Text className="btn-text">
            {submitting ? "提交中..." : hasActiveUploads ? "上传中..." : "提交作业"}
          </Text>
        </View>
      </View>
    </View>
  );
}
