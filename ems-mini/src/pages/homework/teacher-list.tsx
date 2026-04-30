/**
 * 老师作业管理列表 — 选择班级 → 查看该班作业 → 点击进入提交详情
 */

import { useState, useCallback } from "react";
import { View, Text, Picker } from "@tarojs/components";
import Taro, { useDidShow, usePullDownRefresh } from "@tarojs/taro";
import { request } from "../../utils/request";
import { authReady, getToken } from "../../utils/auth";
import "./teacher-list.scss";

interface ClassItem {
  id: string;
  name: string;
  campusName: string;
  teacherType: number;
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

export default function TeacherHomeworkListPage() {
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [homeworks, setHomeworks] = useState<HomeworkItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [classesLoaded, setClassesLoaded] = useState(false);

  const loadClasses = useCallback(async () => {
    await authReady;
    if (!getToken()) {
      Taro.redirectTo({ url: "/pages/login/index" });
      return;
    }

    const res = await request<ClassItem[]>({
      url: "/api/wechat/mini/my-classes",
    });
    if (res.success && Array.isArray(res.data)) {
      setClasses(res.data);
      setClassesLoaded(true);
      if (res.data.length > 0) {
        loadHomeworks(res.data[0].id);
      } else {
        setLoading(false);
      }
    } else {
      setLoading(false);
    }
  }, []);

  const loadHomeworks = useCallback(async (classId: string) => {
    setLoading(true);
    const res = await request<HomeworkItem[]>({
      url: `/api/wechat/mini/homeworks?classId=${classId}&page=1&pageSize=50`,
    });
    if (res.success && Array.isArray(res.data)) {
      setHomeworks(res.data);
    }
    setLoading(false);
    Taro.stopPullDownRefresh();
  }, []);

  useDidShow(() => {
    if (!classesLoaded) {
      loadClasses();
    } else if (classes.length > 0) {
      loadHomeworks(classes[selectedIdx].id);
    }
  });

  usePullDownRefresh(() => {
    if (classes.length > 0) {
      loadHomeworks(classes[selectedIdx].id);
    } else {
      Taro.stopPullDownRefresh();
    }
  });

  function handleClassChange(e: unknown) {
    const idx = Number((e as { detail: { value: string } }).detail.value);
    setSelectedIdx(idx);
    loadHomeworks(classes[idx].id);
  }

  function goToDetail(homeworkId: string) {
    Taro.navigateTo({
      url: `/pages/homework/teacher-detail?homeworkId=${homeworkId}`,
    });
  }

  return (
    <View className="teacher-list">
      {/* 班级选择器 */}
      {classes.length > 0 && (
        <View className="class-picker-wrap">
          <Picker
            mode="selector"
            range={classes.map((c) => c.name)}
            value={selectedIdx}
            onChange={handleClassChange}
          >
            <View className="class-picker">
              <Text className="picker-label">班级：</Text>
              <Text className="picker-value">{classes[selectedIdx]?.name}</Text>
              <Text className="picker-arrow">▼</Text>
            </View>
          </Picker>
        </View>
      )}

      {/* 作业列表 */}
      {loading && homeworks.length === 0 && (
        <View className="empty-state"><Text>加载中...</Text></View>
      )}

      {!loading && classes.length === 0 && (
        <View className="empty-state">
          <Text className="empty-icon">📚</Text>
          <Text>暂无任教班级</Text>
        </View>
      )}

      {!loading && classes.length > 0 && homeworks.length === 0 && (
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
            onClick={() => goToDetail(hw.id)}
          >
            <View className="card-top">
              <Text className="card-title">{hw.title}</Text>
              <Text className="card-status" style={{ color: st.color }}>
                {st.label}
              </Text>
            </View>

            {/* 提交统计 */}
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
