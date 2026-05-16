/**
 * 老师批改页 — 查看学生提交内容 → 评分 + 评语 → 提交批改
 */

import { useState, useCallback } from "react";
import { View, Text, Image, Video, Input } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { request } from "../../utils/request";
import { authReady, getToken } from "../../utils/auth";
import AudioPlayer from "../../components/audio-player";
import "./grade.scss";

interface Attachment {
  id: string;
  type: string;
  fileName: string;
  fileUrl: string;
  mimeType: string;
  annotatedFileUrl?: string | null;
}

interface Submission {
  id: string;
  submitted: boolean;
  submittedAt: string | null;
  score: number | null;
  feedback: string | null;
  gradedAt: string | null;
  status: number;
  attachments: Attachment[];
}

interface HomeworkDetail {
  id: string;
  title: string;
  content: string | null;
  contentFormat: number;
  expiryDate: string | null;
  status: number;
  requireImage: boolean;
  requireAudio: boolean;
  requireVideo: boolean;
  creator: { id: string; nickname: string } | null;
  class: { id: string; name: string } | null;
  attachments: Attachment[];
  submission: Submission | null;
}

/** 常用评语模板 */
const QUICK_COMMENTS = [
  "很棒，继续保持！",
  "认真完成，有进步！",
  "需要更加仔细哦",
  "请按要求重新提交",
  "基础掌握不错，加油！",
  "表现优秀，值得表扬！",
];

export default function GradePage() {
  const [detail, setDetail] = useState<HomeworkDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [homeworkId, setHomeworkId] = useState("");
  const [studentId, setStudentId] = useState("");

  // 批改表单
  const [score, setScore] = useState("");
  const [feedback, setFeedback] = useState("");
  const [submitting, setSubmitting] = useState(false);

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

    setLoading(true);
    const res = await request<HomeworkDetail>({
      url: `/api/wechat/mini/homeworks/${hid}/student/${sid}`,
    });
    if (res.success && res.data) {
      setDetail(res.data);
      // 回填已有批改数据
      const sub = res.data.submission;
      if (sub && sub.status === 2) {
        setScore(sub.score !== null ? String(sub.score) : "");
        setFeedback(sub.feedback || "");
      }
    }
    setLoading(false);
  }, [homeworkId, studentId]);

  useDidShow(() => { loadData(); });

  /** 预览图片 */
  function previewImage(url: string, urls: string[]) {
    Taro.previewImage({ current: url, urls });
  }

  /** 快速插入评语 */
  function insertComment(text: string) {
    setFeedback((prev) => prev ? `${prev}；${text}` : text);
  }

  /** 提交批改 */
  async function handleGrade() {
    const scoreNum = score ? parseInt(score, 10) : undefined;
    if (scoreNum !== undefined && (isNaN(scoreNum) || scoreNum < 0 || scoreNum > 100)) {
      Taro.showToast({ title: "评分请输入0-100", icon: "none" });
      return;
    }

    if (!scoreNum && !feedback.trim()) {
      Taro.showToast({ title: "请至少填写评分或评语", icon: "none" });
      return;
    }

    setSubmitting(true);
    try {
      const res = await request({
        url: `/api/wechat/mini/homeworks/${homeworkId}/grade/${studentId}`,
        method: "PUT",
        data: {
          score: scoreNum,
          feedback: feedback.trim() || undefined,
        },
      });

      if (res.success) {
        Taro.showToast({ title: "批改成功", icon: "success" });
        setTimeout(() => Taro.navigateBack(), 1500);
      } else {
        Taro.showToast({ title: res.error?.message || "批改失败", icon: "none" });
      }
    } catch {
      Taro.showToast({ title: "批改失败", icon: "none" });
    } finally {
      setSubmitting(false);
    }
  }

  /** 渲染附件列表 */
  function renderAttachments(attachments: Attachment[]) {
    if (!attachments.length) return null;

    const images = attachments.filter((a) => a.type === "image");
    const audios = attachments.filter((a) => a.type === "audio");
    const videos = attachments.filter((a) => a.type === "video");

    return (
      <View className="attachments">
        {images.length > 0 && (
          <View className="image-grid">
            {images.map((img) => {
              const displayUrl = img.annotatedFileUrl || img.fileUrl;
              const annotated = !!img.annotatedFileUrl;
              return (
                <View key={img.id} className="att-image-wrap">
                  <Image
                    src={displayUrl}
                    className="att-image"
                    mode="aspectFill"
                    onClick={() => previewImage(displayUrl, images.map((i) => i.annotatedFileUrl || i.fileUrl))}
                  />
                  {annotated && <Text className="badge-annotated">已批注</Text>}
                  <View
                    className="btn-annotate"
                    onClick={() => Taro.navigateTo({ url: `/pages/homework/annotate?attId=${img.id}` })}
                  >
                    <Text>{annotated ? "修改批注" : "批注"}</Text>
                  </View>
                </View>
              );
            })}
          </View>
        )}
        {audios.map((a) => (
          <AudioPlayer key={a.id} src={a.fileUrl} title={a.fileName} />
        ))}
        {videos.map((v) => (
          <Video key={v.id} src={v.fileUrl} className="video-player" />
        ))}
      </View>
    );
  }

  if (loading) {
    return (
      <View className="grade-page">
        <View className="empty-state"><Text>加载中...</Text></View>
      </View>
    );
  }

  if (!detail) {
    return (
      <View className="grade-page">
        <View className="empty-state"><Text>数据不存在</Text></View>
      </View>
    );
  }

  const sub = detail.submission;
  const isGraded = sub?.status === 2;

  return (
    <View className="grade-page">
      {/* 作业信息 */}
      <View className="section">
        <Text className="hw-title">{detail.title}</Text>
        <Text className="hw-class">{detail.class?.name || ""}</Text>
      </View>

      {/* 学生提交内容 */}
      <View className="section">
        <Text className="section-title">学生提交</Text>
        {!sub || sub.status === 0 ? (
          <Text className="empty-text">尚未提交</Text>
        ) : (
          <View className="submission-body">
            {sub.submittedAt && (
              <Text className="submit-time">
                提交时间：{new Date(sub.submittedAt).toLocaleString("zh-CN")}
              </Text>
            )}
            {renderAttachments(sub.attachments)}
            {sub.attachments.length === 0 && (
              <Text className="empty-text">无内容</Text>
            )}
          </View>
        )}
      </View>

      {/* 批改表单 — 只有已提交才显示 */}
      {sub && sub.status >= 1 && (
        <View className="section grade-form">
          <Text className="section-title">
            {isGraded ? "修改批改" : "批改"}
          </Text>

          {/* 评分 */}
          <View className="form-row">
            <Text className="form-label">评分</Text>
            <View className="score-input-wrap">
              <Input
                className="score-input"
                type="number"
                placeholder="0-100"
                maxlength={3}
                value={score}
                onInput={(e) => setScore(e.detail.value)}
              />
              <Text className="score-unit">分</Text>
            </View>
          </View>

          {/* 快速评语 */}
          <View className="form-row">
            <Text className="form-label">快速评语</Text>
            <View className="quick-comments">
              {QUICK_COMMENTS.map((c, i) => (
                <View
                  key={i}
                  className="comment-chip"
                  onClick={() => insertComment(c)}
                >
                  <Text className="chip-text">{c}</Text>
                </View>
              ))}
            </View>
          </View>

          {/* 评语输入 */}
          <View className="form-row">
            <Text className="form-label">评语</Text>
            <textarea
              className="feedback-textarea"
              placeholder="请输入评语..."
              value={feedback}
              onInput={(e) => setFeedback((e as unknown as { detail: { value: string } }).detail.value)}
              maxLength={1000}
            />
          </View>
        </View>
      )}

      {/* 提交按钮 */}
      {sub && sub.status >= 1 && (
        <View className="bottom-action">
          <View
            className={`grade-btn ${submitting ? "disabled" : ""}`}
            onClick={submitting ? undefined : handleGrade}
          >
            <Text className="btn-text">
              {submitting ? "提交中..." : isGraded ? "更新批改" : "提交批改"}
            </Text>
          </View>
        </View>
      )}
    </View>
  );
}
