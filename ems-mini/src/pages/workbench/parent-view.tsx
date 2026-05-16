/**
 * 工作台 — 家长视角
 * 顶部孩子 chip 切换 + 当前孩子的作业列表
 */

import { useState, useEffect, useCallback } from "react";
import { View, Text, ScrollView } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { request } from "../../utils/request";
import type { WorkbenchContext } from "../../utils/workbench";

interface HomeworkItem {
  id: string;
  status: number;
  score: number | null;
  homework: {
    id: string;
    title: string;
    expiryDate: string | null;
    class: { id: string; name: string } | null;
    creator: { id: string; nickname: string } | null;
  };
}

const STATUS_MAP: Record<number, { label: string; color: string }> = {
  0: { label: "未提交", color: "#e74c3c" },
  1: { label: "已提交", color: "#f39c12" },
  2: { label: "已批改", color: "#27ae60" },
};

function isOverdue(expiryDate: string | null) {
  return !!expiryDate && new Date(expiryDate) < new Date();
}

export default function ParentView({ ctx }: { ctx: WorkbenchContext }) {
  const students = ctx.studentList ?? [];
  const [activeId, setActiveId] = useState(students[0]?.id ?? "");
  const [list, setList] = useState<HomeworkItem[]>([]);
  const [loading, setLoading] = useState(true);

  const loadHomeworks = useCallback(async (sid: string) => {
    if (!sid) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const res = await request<HomeworkItem[]>({
      url: `/api/wechat/mini/homeworks?studentId=${sid}&page=1&pageSize=50`,
    });
    if (res.success && Array.isArray(res.data)) {
      const sorted = [...res.data].sort((a, b) => {
        if (a.status !== b.status) return a.status - b.status;
        const aDate = a.homework.expiryDate || "9999";
        const bDate = b.homework.expiryDate || "9999";
        return aDate.localeCompare(bDate);
      });
      setList(sorted);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (activeId) void loadHomeworks(activeId);
  }, [activeId, loadHomeworks]);

  function goDetail(homeworkId: string) {
    Taro.navigateTo({
      url: `/pages/homework/detail?homeworkId=${homeworkId}&studentId=${activeId}`,
    });
  }

  if (students.length === 0) {
    return (
      <View className="empty-state">
        <Text className="empty-icon">👶</Text>
        <Text className="empty-text">暂未关联学生</Text>
        <Text className="empty-hint">请联系学校老师关联您的账号</Text>
      </View>
    );
  }

  const submittedCount = list.filter((it) => it.status === 1).length;
  const gradedCount = list.filter((it) => it.status === 2).length;

  return (
    <View>
      {/* 多孩子横向 chip 切换 */}
      {students.length > 1 && (
        <ScrollView scrollX className="child-chips">
          {students.map((s) => (
            <View
              key={s.id}
              className={`chip ${s.id === activeId ? "active" : ""}`}
              onClick={() => setActiveId(s.id)}
            >
              <Text>{s.name}</Text>
            </View>
          ))}
        </ScrollView>
      )}

      {/* KPI 指标条 */}
      <View className="kpi-row">
        <View className="kpi-card">
          <Text className="kpi-value pending">{list.filter((it) => it.status === 0).length}</Text>
          <Text className="kpi-label">待提交</Text>
        </View>
        <View className="kpi-card">
          <Text className="kpi-value submitted">{submittedCount}</Text>
          <Text className="kpi-label">已提交</Text>
        </View>
        <View className="kpi-card">
          <Text className="kpi-value graded">{gradedCount}</Text>
          <Text className="kpi-label">已批改</Text>
        </View>
      </View>

      {loading && list.length === 0 && (
        <View className="empty-state"><Text>加载中...</Text></View>
      )}

      {!loading && list.length === 0 && (
        <View className="empty-state">
          <Text className="empty-icon">📝</Text>
          <Text>暂无作业</Text>
        </View>
      )}

      {list.map((item) => {
        const st = STATUS_MAP[item.status] || STATUS_MAP[0];
        const hw = item.homework;
        const overdue = item.status === 0 && isOverdue(hw.expiryDate);
        return (
          <View
            key={item.id}
            className={`homework-card ${overdue ? "overdue" : ""}`}
            onClick={() => goDetail(hw.id)}
          >
            <View className="card-top">
              <Text className="card-title">{hw.title}</Text>
              <Text className="card-status" style={{ color: st.color }}>
                {st.label}
                {item.status === 2 && item.score !== null && ` ${item.score}分`}
              </Text>
            </View>
            <View className="card-info">
              {hw.class && <Text className="info-item">{hw.class.name}</Text>}
              {hw.creator && <Text className="info-item">布置人：{hw.creator.nickname}</Text>}
            </View>
            <View className="card-bottom">
              <Text className="card-date">
                {hw.expiryDate
                  ? `截止：${new Date(hw.expiryDate).toLocaleDateString("zh-CN", { timeZone: "UTC" })}`
                  : "无截止日期"}
                {overdue && " (已过期)"}
              </Text>
              <Text className="card-arrow">→</Text>
            </View>
          </View>
        );
      })}
    </View>
  );
}
