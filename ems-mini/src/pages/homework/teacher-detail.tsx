/**
 * 老师查看某作业的全部学生提交状态 — 点击进入批改
 */

import { useState, useCallback } from "react";
import { View, Text, Image } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { request } from "../../utils/request";
import { authReady, getToken } from "../../utils/auth";
import "./teacher-detail.scss";

interface StudentSubmission {
  id: string;
  studentId: string;
  studentName: string;
  submitted: boolean;
  submittedAt: string | null;
  score: number | null;
  feedback: string | null;
  gradedAt: string | null;
  status: number; // 0=未提交 1=已提交 2=已批改
  attachments: Array<{
    id: string;
    type: string;
    fileUrl: string;
    fileName: string;
  }>;
}

interface HomeworkInfo {
  id: string;
  title: string;
  status: number;
  class: { id: string; name: string } | null;
  students: StudentSubmission[];
}

const STATUS_MAP: Record<number, { label: string; color: string; bg: string }> = {
  0: { label: "未提交", color: "#e74c3c", bg: "#fff5f5" },
  1: { label: "待批改", color: "#f39c12", bg: "#fffbe6" },
  2: { label: "已批改", color: "#27ae60", bg: "#f6ffed" },
};

export default function TeacherDetailPage() {
  const [info, setInfo] = useState<HomeworkInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [homeworkId, setHomeworkId] = useState("");
  const [filter, setFilter] = useState<number | null>(null); // null=全部

  const loadData = useCallback(async () => {
    await authReady;
    if (!getToken()) {
      Taro.redirectTo({ url: "/pages/login/index" });
      return;
    }

    const instance = Taro.getCurrentInstance();
    const hid = instance?.router?.params?.homeworkId || homeworkId;
    if (!hid) return;
    setHomeworkId(hid);

    setLoading(true);
    const res = await request<HomeworkInfo>({
      url: `/api/wechat/mini/homeworks/${hid}/submissions`,
    });
    if (res.success) {
      setInfo(res.data);
    }
    setLoading(false);
  }, [homeworkId]);

  useDidShow(() => { loadData(); });

  function goGrade(studentId: string) {
    Taro.navigateTo({
      url: `/pages/homework/grade?homeworkId=${homeworkId}&studentId=${studentId}`,
    });
  }

  if (loading) {
    return (
      <View className="teacher-detail">
        <View className="empty-state"><Text>加载中...</Text></View>
      </View>
    );
  }

  if (!info) {
    return (
      <View className="teacher-detail">
        <View className="empty-state"><Text>作业不存在</Text></View>
      </View>
    );
  }

  const students = info.students;
  const total = students.length;
  const submittedCount = students.filter((s) => s.status >= 1).length;
  const gradedCount = students.filter((s) => s.status === 2).length;

  const filtered = filter !== null
    ? students.filter((s) => s.status === filter)
    : students;

  return (
    <View className="teacher-detail">
      {/* 作业信息 */}
      <View className="section header-section">
        <Text className="hw-title">{info.title}</Text>
        {info.class && <Text className="hw-class">{info.class.name}</Text>}
      </View>

      {/* 统计概览 */}
      <View className="section stats-section">
        <View
          className={`stat-chip ${filter === null ? "active" : ""}`}
          onClick={() => setFilter(null)}
        >
          <Text className="chip-text">全部 {total}</Text>
        </View>
        <View
          className={`stat-chip ${filter === 0 ? "active" : ""}`}
          onClick={() => setFilter(0)}
        >
          <Text className="chip-text unsubmitted">未提交 {total - submittedCount}</Text>
        </View>
        <View
          className={`stat-chip ${filter === 1 ? "active" : ""}`}
          onClick={() => setFilter(1)}
        >
          <Text className="chip-text pending">待批改 {submittedCount - gradedCount}</Text>
        </View>
        <View
          className={`stat-chip ${filter === 2 ? "active" : ""}`}
          onClick={() => setFilter(2)}
        >
          <Text className="chip-text graded">已批改 {gradedCount}</Text>
        </View>
      </View>

      {/* 学生列表 */}
      {filtered.length === 0 && (
        <View className="empty-state"><Text>无数据</Text></View>
      )}

      {filtered.map((s) => {
        const st = STATUS_MAP[s.status] || STATUS_MAP[0];
        const hasImages = s.attachments?.some((a) => a.type === "image");

        return (
          <View
            key={s.id}
            className="student-row"
            onClick={() => s.status >= 1 ? goGrade(s.studentId) : undefined}
          >
            <View className="row-left">
              <Text className="student-name">{s.studentName}</Text>
              <View className="row-meta">
                <Text
                  className="status-badge"
                  style={{ color: st.color, background: st.bg }}
                >
                  {st.label}
                </Text>
                {s.status === 2 && s.score !== null && (
                  <Text className="score-text">{s.score}分</Text>
                )}
                {s.submittedAt && (
                  <Text className="time-text">
                    {new Date(s.submittedAt).toLocaleString("zh-CN")}
                  </Text>
                )}
              </View>
            </View>

            <View className="row-right">
              {hasImages && (
                <Image
                  src={s.attachments.find((a) => a.type === "image")!.fileUrl}
                  className="preview-thumb"
                  mode="aspectFill"
                />
              )}
              {s.status >= 1 && <Text className="row-arrow">→</Text>}
            </View>
          </View>
        );
      })}
    </View>
  );
}
