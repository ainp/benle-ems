/**
 * 校英 SchoolIn 第二级：选班级
 * 接 URL 参数 schoolDictId / schoolName
 */

import { useState } from "react";
import { View, Text, ScrollView } from "@tarojs/components";
import Taro, { useDidShow, useRouter } from "@tarojs/taro";
import { request } from "../../utils/request";
import type { ClassItem } from "../../utils/schoolin";
import "./schoolin.scss";

export default function ClassListPage() {
  const router = useRouter();
  const schoolDictId = router.params.schoolDictId || "";
  const schoolName = decodeURIComponent(router.params.schoolName || "");

  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [loading, setLoading] = useState(true);

  useDidShow(() => {
    void (async () => {
      setLoading(true);
      const res = await request<ClassItem[]>({
        url: `/api/wechat/mini/schoolin/classes?schoolDictId=${schoolDictId}`,
      });
      if (res.success && Array.isArray(res.data)) {
        setClasses(res.data);
      }
      setLoading(false);
    })();
  });

  const goClassmates = (c: ClassItem) => {
    const params = new URLSearchParams({
      schoolDictId,
      schoolName: encodeURIComponent(schoolName),
      grade: c.normalizedGrade === null ? "null" : String(c.normalizedGrade),
      classNo: c.normalizedClassNo === null ? "null" : String(c.normalizedClassNo),
      label: encodeURIComponent(c.label),
    });
    Taro.navigateTo({ url: `/pages/schoolin/classmates?${params}` });
  };

  const totalStudents = classes.reduce((sum, c) => sum + c.studentCount, 0);

  return (
    <View className="schoolin-page">
      <View className="header-card">
        <Text className="header-card-title">{schoolName}</Text>
        <Text className="header-card-meta">共 {totalStudents} 名学生 · {classes.length} 个班级</Text>
      </View>

      <ScrollView scrollY className="class-list">
        {loading && <View className="loading-text">加载中...</View>}
        {!loading && classes.length === 0 && (
          <View className="empty-text">该校尚无学生数据</View>
        )}
        {classes.map((c) => {
          const isUnrecognized = c.normalizedGrade === null || c.normalizedClassNo === null;
          return (
            <View
              key={`${c.normalizedGrade}-${c.normalizedClassNo}`}
              className={`class-row ${isUnrecognized ? "class-row-dim" : ""}`}
              onClick={() => goClassmates(c)}
            >
              <Text className="class-label">{c.label}</Text>
              <View className="class-row-right">
                <Text className="class-count">{c.studentCount}</Text>
                <Text className="class-arrow">›</Text>
              </View>
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}
