/**
 * 家长首页 — 我的孩子列表，点击进入对应学生的作业列表
 */

import { useState, useCallback } from "react";
import { View, Text, Image } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { request } from "../../utils/request";
import { authReady, getToken } from "../../utils/auth";
import "./index.scss";

interface StudentItem {
  id: string;
  name: string;
  nickname: string | null;
  avatar: string | null;
  gender: number | null;
  campus: { id: string; name: string } | null;
}

export default function HomeworkIndexPage() {
  const [students, setStudents] = useState<StudentItem[]>([]);
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    await authReady;
    if (!getToken()) {
      Taro.redirectTo({ url: "/pages/login/index" });
      return;
    }

    setLoading(true);
    const res = await request<StudentItem[]>({
      url: "/api/wechat/mini/my-students",
    });
    if (res.success && Array.isArray(res.data)) {
      setStudents(res.data);

      // 如果只有一个孩子，直接跳转到作业列表
      if (res.data.length === 1) {
        Taro.redirectTo({
          url: `/pages/homework/list?studentId=${res.data[0].id}`,
        });
        return;
      }
    }
    setLoading(false);
  }, []);

  useDidShow(() => { loadData(); });

  function goToHomework(studentId: string) {
    Taro.navigateTo({
      url: `/pages/homework/list?studentId=${studentId}`,
    });
  }

  if (loading) {
    return (
      <View className="homework-index">
        <View className="empty-state"><Text>加载中...</Text></View>
      </View>
    );
  }

  return (
    <View className="homework-index">
      <View className="page-header">
        <Text className="page-title">我的孩子</Text>
        <Text className="page-subtitle">选择孩子查看作业</Text>
      </View>

      {students.length === 0 && (
        <View className="empty-state">
          <Text className="empty-icon">👶</Text>
          <Text className="empty-text">暂未关联学生</Text>
          <Text className="empty-hint">请联系学校老师关联您的账号</Text>
        </View>
      )}

      {students.map((student) => (
        <View
          key={student.id}
          className="student-card"
          onClick={() => goToHomework(student.id)}
        >
          <View className="student-avatar">
            {student.avatar ? (
              <Image src={student.avatar} className="avatar-img" mode="aspectFill" />
            ) : (
              <View className="avatar-placeholder">
                <Text className="avatar-text">
                  {(student.name || "?").slice(0, 1)}
                </Text>
              </View>
            )}
          </View>
          <View className="student-info">
            <Text className="student-name">{student.name}</Text>
            {student.campus && (
              <Text className="student-campus">{student.campus.name}</Text>
            )}
          </View>
          <Text className="card-arrow">→</Text>
        </View>
      ))}
    </View>
  );
}
