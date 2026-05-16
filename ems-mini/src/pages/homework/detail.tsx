/**
 * 作业详情 — 家长查看作业内容 + 我的提交状态 + 批改结果
 */

import { useState, useCallback } from "react";
import { View, Text, Image, Video } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { request } from "../../utils/request";
import { authReady, getToken } from "../../utils/auth";
import AudioPlayer from "../../components/audio-player";
import "./detail.scss";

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
  createdAt: string;
  requireImage: boolean;
  requireAudio: boolean;
  requireVideo: boolean;
  creator: { id: string; nickname: string } | null;
  class: { id: string; name: string } | null;
  attachments: Attachment[];
  submission: Submission | null;
}

export default function HomeworkDetailPage() {
  const [detail, setDetail] = useState<HomeworkDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [homeworkId, setHomeworkId] = useState("");
  const [studentId, setStudentId] = useState("");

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
    if (res.success) {
      setDetail(res.data);
    }
    setLoading(false);
  }, [homeworkId, studentId]);

  useDidShow(() => { loadData(); });

  function goSubmit() {
    Taro.navigateTo({
      url: `/pages/homework/submit?homeworkId=${homeworkId}&studentId=${studentId}`,
    });
  }

  /** 预览图片 */
  function previewImage(url: string, urls: string[]) {
    Taro.previewImage({ current: url, urls });
  }

  /** 渲染作业内容（纯文本或 JSON blocks） */
  function renderContent(content: string | null, contentFormat: number) {
    if (!content) return null;

    if (contentFormat === 1) {
      return <Text className="content-text">{content}</Text>;
    }

    // JSON blocks（Tiptap ProseMirror JSON）
    try {
      const json = JSON.parse(content);
      return renderTiptapContent(json);
    } catch {
      return <Text className="content-text">{content}</Text>;
    }
  }

  /** 简易渲染 Tiptap ProseMirror JSON */
  function renderTiptapContent(doc: { type: string; content?: unknown[] }) {
    if (!doc.content) return null;
    return (
      <View className="tiptap-content">
        {doc.content.map((node: unknown, i: number) =>
          renderNode(node as TiptapNode, i),
        )}
      </View>
    );
  }

  interface TiptapNode {
    type: string;
    content?: TiptapNode[];
    text?: string;
    attrs?: Record<string, string>;
    marks?: Array<{ type: string; attrs?: Record<string, string> }>;
  }

  function renderNode(node: TiptapNode, key: number): JSX.Element | null {
    switch (node.type) {
      case "paragraph":
        return (
          <View key={key} className="p-node">
            {node.content?.map((child, j) => renderNode(child, j))}
          </View>
        );
      case "text": {
        const isLink = node.marks?.find((m) => m.type === "link");
        if (isLink) {
          const href = isLink.attrs?.href || "";
          const text = node.text || "";
          if (href.match(/\.(mp3|m4a|aac|wav)(\?|$)/i)) {
            return (
              <View key={key}>
                <AudioPlayer src={href} title={text} />
              </View>
            );
          }
          if (href.match(/\.(mp4|mov|webm)(\?|$)/i)) {
            return (
              <View key={key} className="video-container">
                <Video src={href} className="video-player" />
              </View>
            );
          }
          return <Text key={key} className="link-text">{text}</Text>;
        }
        return <Text key={key}>{node.text}</Text>;
      }
      case "image":
        return (
          <Image
            key={key}
            src={node.attrs?.src || ""}
            className="content-image"
            mode="widthFix"
            onClick={() => previewImage(node.attrs?.src || "", [node.attrs?.src || ""])}
          />
        );
      default:
        return null;
    }
  }

  /** 渲染附件列表 */
  function renderAttachments(attachments: Attachment[], label: string) {
    if (!attachments.length) return null;

    const images = attachments.filter((a) => a.type === "image");
    const audios = attachments.filter((a) => a.type === "audio");
    const videos = attachments.filter((a) => a.type === "video");

    return (
      <View className="attachments-section">
        {images.length > 0 && (
          <View className="attachment-group">
            {images.map((img) => {
              // 家长视角：优先显示老师批注后的合成图
              const url = img.annotatedFileUrl || img.fileUrl;
              const allUrls = images.map((i) => i.annotatedFileUrl || i.fileUrl);
              return (
                <Image
                  key={img.id}
                  src={url}
                  className="attachment-image"
                  mode="aspectFill"
                  onClick={() => previewImage(url, allUrls)}
                />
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
      <View className="homework-detail">
        <View className="empty-state"><Text>加载中...</Text></View>
      </View>
    );
  }

  if (!detail) {
    return (
      <View className="homework-detail">
        <View className="empty-state"><Text>作业不存在</Text></View>
      </View>
    );
  }

  const sub = detail.submission;
  const canSubmit = (!sub || sub.status === 0) && detail.status === 1;
  const requirements = [
    detail.requireImage && "图片",
    detail.requireAudio && "音频",
    detail.requireVideo && "视频",
  ].filter(Boolean);

  return (
    <View className="homework-detail">
      {/* 基本信息 */}
      <View className="section">
        <Text className="detail-title">{detail.title}</Text>
        <View className="meta-row">
          <Text className="meta-item">布置人：{detail.creator?.nickname || "-"}</Text>
          <Text className="meta-item">{detail.class?.name || ""}</Text>
        </View>
        <View className="meta-row">
          <Text className="meta-item">
            截止：{detail.expiryDate
              ? new Date(detail.expiryDate).toLocaleDateString("zh-CN", { timeZone: "UTC" })
              : "无"}
          </Text>
          {requirements.length > 0 && (
            <Text className="meta-item">要求：{requirements.join("、")}</Text>
          )}
        </View>
      </View>

      {/* 作业内容 */}
      <View className="section">
        <Text className="section-title">作业内容</Text>
        <View className="section-body">
          {renderContent(detail.content, detail.contentFormat)}
          {renderAttachments(detail.attachments, "作业附件")}
          {!detail.content && detail.attachments.length === 0 && (
            <Text className="empty-text">无内容</Text>
          )}
        </View>
      </View>

      {/* 我的提交 */}
      <View className="section">
        <Text className="section-title">我的提交</Text>
        <View className="section-body">
          {!sub || sub.status === 0 ? (
            <Text className="empty-text">尚未提交</Text>
          ) : (
            <View>
              <Text className="submit-time">
                提交时间：{sub.submittedAt
                  ? new Date(sub.submittedAt).toLocaleString("zh-CN")
                  : "-"}
              </Text>
              {renderAttachments(sub.attachments, "提交附件")}
            </View>
          )}
        </View>
      </View>

      {/* 批改结果 */}
      {sub && sub.status === 2 && (
        <View className="section grade-section">
          <Text className="section-title">批改结果</Text>
          <View className="section-body">
            <View className="grade-score">
              <Text className="score-label">评分</Text>
              <Text className="score-value">{sub.score ?? "-"}</Text>
              <Text className="score-unit">分</Text>
            </View>
            {sub.feedback && (
              <View className="grade-feedback">
                <Text className="feedback-label">老师评语</Text>
                <Text className="feedback-text">{sub.feedback}</Text>
              </View>
            )}
          </View>
        </View>
      )}

      {/* 操作按钮 */}
      {canSubmit && (
        <View className="bottom-action">
          <View className="submit-btn" onClick={goSubmit}>
            <Text className="btn-text">
              {sub && sub.status === 0 ? "去提交作业" : "去提交作业"}
            </Text>
          </View>
        </View>
      )}
    </View>
  );
}
