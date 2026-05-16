/**
 * 工作台 — 教师视角
 * 班级 picker + 当前班作业卡片 + KPI（待批改/今日提交）
 */

import { useState, useCallback, useEffect } from "react";
import { View, Text, Picker } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { request } from "../../utils/request";

interface ClassItem {
  id: string;
  name: string;
  campusName: string;
  homeworkCount: number;
}

interface HomeworkItem {
  id: string;
  title: string;
  status: number;
  expiryDate: string | null;
  createdAt: string;
  _count: { students: number };
  submittedCount: number;
  gradedCount: number;
}

const STATUS_MAP: Record<number, { label: string; color: string }> = {
  0: { label: "草稿", color: "#bbb" },
  1: { label: "已发布", color: "#1890ff" },
  2: { label: "已关闭", color: "#999" },
};

export default function TeacherView() {
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [homeworks, setHomeworks] = useState<HomeworkItem[]>([]);
  const [loading, setLoading] = useState(true);

  const loadHomeworks = useCallback(async (classId: string) => {
    setLoading(true);
    const res = await request<HomeworkItem[]>({
      url: `/api/wechat/mini/homeworks?classId=${classId}&page=1&pageSize=50`,
    });
    if (res.success && Array.isArray(res.data)) {
      setHomeworks(res.data);
    }
    setLoading(false);
  }, []);

  const loadClasses = useCallback(async () => {
    const res = await request<ClassItem[]>({
      url: "/api/wechat/mini/my-classes",
    });
    if (res.success && Array.isArray(res.data)) {
      setClasses(res.data);
      if (res.data.length > 0) {
        await loadHomeworks(res.data[0].id);
      } else {
        setLoading(false);
      }
    } else {
      setLoading(false);
    }
  }, [loadHomeworks]);

  useEffect(() => {
    void loadClasses();
  }, [loadClasses]);

  function handleChange(e: unknown) {
    const idx = Number((e as { detail: { value: string } }).detail.value);
    setSelectedIdx(idx);
    void loadHomeworks(classes[idx].id);
  }

  function goDetail(homeworkId: string) {
    Taro.navigateTo({
      url: `/pages/homework/teacher-detail?homeworkId=${homeworkId}`,
    });
  }

  const pendingGrading = homeworks.reduce(
    (sum, hw) => sum + (hw.submittedCount - hw.gradedCount),
    0,
  );
  const totalSubmitted = homeworks.reduce((sum, hw) => sum + hw.submittedCount, 0);

  if (loading && classes.length === 0) {
    return <View className="empty-state"><Text>加载中...</Text></View>;
  }

  if (classes.length === 0) {
    return (
      <View className="empty-state">
        <Text className="empty-icon">📚</Text>
        <Text>暂无任教班级</Text>
      </View>
    );
  }

  return (
    <View>
      <View className="class-picker-wrap">
        <Picker
          mode="selector"
          range={classes.map((c) => c.name)}
          value={selectedIdx}
          onChange={handleChange}
        >
          <View className="class-picker">
            <Text className="picker-label">班级：</Text>
            <Text className="picker-value">{classes[selectedIdx]?.name}</Text>
            <Text className="picker-arrow">▼</Text>
          </View>
        </Picker>
      </View>

      <View className="kpi-row">
        <View className="kpi-card">
          <Text className="kpi-value pending">{pendingGrading}</Text>
          <Text className="kpi-label">待批改</Text>
        </View>
        <View className="kpi-card">
          <Text className="kpi-value submitted">{totalSubmitted}</Text>
          <Text className="kpi-label">已提交</Text>
        </View>
        <View className="kpi-card">
          <Text className="kpi-value graded">{homeworks.length}</Text>
          <Text className="kpi-label">作业数</Text>
        </View>
      </View>

      {!loading && homeworks.length === 0 && (
        <View className="empty-state">
          <Text className="empty-icon">📝</Text>
          <Text>暂无作业</Text>
        </View>
      )}

      {homeworks.map((hw) => {
        const st = STATUS_MAP[hw.status] || STATUS_MAP[0];
        const total = hw._count.students;
        const allGraded = hw.gradedCount === total && total > 0;
        return (
          <View
            key={hw.id}
            className="homework-card"
            onClick={() => goDetail(hw.id)}
          >
            <View className="card-top">
              <Text className="card-title">{hw.title}</Text>
              <Text className="card-status" style={{ color: st.color }}>
                {st.label}
              </Text>
            </View>
            <View className="card-stats">
              <View className="stat-item">
                <Text className="stat-value">{total}</Text>
                <Text className="stat-label">总人数</Text>
              </View>
              <View className="stat-item">
                <Text className="stat-value submitted">{hw.submittedCount}</Text>
                <Text className="stat-label">已提交</Text>
              </View>
              <View className="stat-item">
                <Text className={`stat-value ${allGraded ? "graded-all" : "graded"}`}>
                  {hw.gradedCount}
                </Text>
                <Text className="stat-label">已批改</Text>
              </View>
            </View>
            <View className="card-bottom">
              <Text className="card-date">
                {hw.expiryDate
                  ? `截止：${new Date(hw.expiryDate).toLocaleDateString("zh-CN", { timeZone: "UTC" })}`
                  : "无截止日期"}
              </Text>
              <Text className="card-arrow">→</Text>
            </View>
          </View>
        );
      })}
    </View>
  );
}
