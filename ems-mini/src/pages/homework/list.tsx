/**
 * 作业列表 — 家长视角（我孩子的作业）
 */

import { useState, useCallback } from "react";
import { View, Text } from "@tarojs/components";
import Taro, { useDidShow, usePullDownRefresh } from "@tarojs/taro";
import { request } from "../../utils/request";
import { authReady, getToken } from "../../utils/auth";
import "./list.scss";

interface HomeworkItem {
  id: string;
  homeworkId: string;
  studentId: string;
  submitted: boolean;
  submittedAt: string | null;
  score: number | null;
  status: number; // 0=未提交 1=已提交 2=已批改
  homework: {
    id: string;
    title: string;
    expiryDate: string | null;
    status: number;
    createdAt: string;
    class: { id: string; name: string } | null;
    creator: { id: string; nickname: string } | null;
  };
}

/** 获取关联的学生 ID（家长绑定的学生） */
async function getMyStudentId(): Promise<string | null> {
  const res = await request<{ studentId: string }>({
    url: "/api/wechat/mini/homeworks?studentId=_self&page=1&pageSize=1",
  });
  // 如果 API 不支持 _self，尝试从 /api/wechat/mini/my-students 获取
  // 暂时返回 null，让调用方处理
  return null;
}

const STATUS_MAP: Record<number, { label: string; color: string }> = {
  0: { label: "未提交", color: "#e74c3c" },
  1: { label: "已提交", color: "#f39c12" },
  2: { label: "已批改", color: "#27ae60" },
};

export default function HomeworkListPage() {
  const [list, setList] = useState<HomeworkItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [studentId, setStudentId] = useState("");

  const loadData = useCallback(async () => {
    await authReady;
    if (!getToken()) {
      Taro.redirectTo({ url: "/pages/login/index" });
      return;
    }

    // 从页面参数获取 studentId
    const instance = Taro.getCurrentInstance();
    const sid = instance?.router?.params?.studentId || studentId;
    if (!sid) {
      // 如果没有 studentId 参数，显示提示
      setLoading(false);
      return;
    }
    setStudentId(sid);

    setLoading(true);
    const res = await request<HomeworkItem[]>({
      url: `/api/wechat/mini/homeworks?studentId=${sid}&page=1&pageSize=50`,
    });
    if (res.success && Array.isArray(res.data)) {
      // 按状态排序：未提交 > 已提交 > 已批改，然后按截止日期排序
      const sorted = [...res.data].sort((a, b) => {
        if (a.status !== b.status) return a.status - b.status;
        const aDate = a.homework.expiryDate || "9999";
        const bDate = b.homework.expiryDate || "9999";
        return aDate < bDate ? -1 : 1;
      });
      setList(sorted);
    }
    setLoading(false);
    Taro.stopPullDownRefresh();
  }, [studentId]);

  useDidShow(() => { loadData(); });
  usePullDownRefresh(() => { loadData(); });

  function navigateToDetail(homeworkId: string) {
    Taro.navigateTo({
      url: `/pages/homework/detail?homeworkId=${homeworkId}&studentId=${studentId}`,
    });
  }

  function isOverdue(expiryDate: string | null): boolean {
    if (!expiryDate) return false;
    return new Date(expiryDate) < new Date();
  }

  return (
    <View className="homework-list">
      <View className="list-header">
        <Text className="header-title">我的作业</Text>
      </View>

      {loading && list.length === 0 && (
        <View className="empty-state">
          <Text>加载中...</Text>
        </View>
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
            onClick={() => navigateToDetail(hw.id)}
          >
            <View className="card-top">
              <Text className="card-title">{hw.title}</Text>
              <Text className="card-status" style={{ color: st.color }}>
                {st.label}
                {item.status === 2 && item.score !== null && ` ${item.score}分`}
              </Text>
            </View>

            <View className="card-info">
              {hw.class && (
                <Text className="info-item">{hw.class.name}</Text>
              )}
              {hw.creator && (
                <Text className="info-item">布置人：{hw.creator.nickname}</Text>
              )}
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
