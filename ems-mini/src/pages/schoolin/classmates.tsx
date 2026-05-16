/**
 * 校英 SchoolIn 第三级：同班 + 同校其他班 校友列表
 * 接 URL 参数 schoolDictId / schoolName / grade / classNo / label
 */

import { useState } from "react";
import { View, Text, ScrollView } from "@tarojs/components";
import Taro, { useDidShow, useRouter } from "@tarojs/taro";
import { request } from "../../utils/request";
import { gradeLabel, type StudentBrief } from "../../utils/schoolin";
import "./schoolin.scss";

interface ClassmatesData {
  sameClass: StudentBrief[];
  otherClasses: StudentBrief[];
  sameClassTotal: number;
  otherClassesTotal: number;
}

export default function ClassmatesPage() {
  const router = useRouter();
  const schoolDictId = router.params.schoolDictId || "";
  const schoolName = decodeURIComponent(router.params.schoolName || "");
  const grade = router.params.grade || "null";
  const classNo = router.params.classNo || "null";
  const label = decodeURIComponent(router.params.label || "");

  const [data, setData] = useState<ClassmatesData | null>(null);
  const [loading, setLoading] = useState(true);

  useDidShow(() => {
    void (async () => {
      setLoading(true);
      const params = new URLSearchParams({ schoolDictId, grade, classNo, page: "1", pageSize: "50" });
      const res = await request<ClassmatesData>({
        url: `/api/wechat/mini/schoolin/classmates?${params}`,
      });
      if (res.success && res.data) setData(res.data);
      setLoading(false);
    })();
  });

  const showOtherSection = grade !== "null" && classNo !== "null";

  return (
    <View className="schoolin-page">
      <View className="header-card">
        <Text className="header-card-title">{schoolName}</Text>
        <Text className="header-card-meta">{label}</Text>
      </View>

      <ScrollView scrollY className="classmates-list">
        {loading && <View className="loading-text">加载中...</View>}
        {!loading && data && (
          <>
            <Section title={`同班同学 (${data.sameClassTotal})`} students={data.sameClass} emptyHint="该班暂无其他学生" />
            {showOtherSection && (
              <Section
                title={`同校其他班 (${data.otherClassesTotal})`}
                students={data.otherClasses}
                emptyHint="同校其他班暂无学生"
              />
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}

function Section({ title, students, emptyHint }: { title: string; students: StudentBrief[]; emptyHint: string }) {
  return (
    <View className="section">
      <Text className="section-header">{title}</Text>
      {students.length === 0 ? (
        <Text className="section-empty">{emptyHint}</Text>
      ) : (
        <View className="student-grid">
          {students.map((s) => <StudentCard key={s.id} student={s} />)}
        </View>
      )}
    </View>
  );
}

function StudentCard({ student }: { student: StudentBrief }) {
  const initial = student.name.charAt(0);
  const gradeText = student.normalizedGrade !== null
    ? gradeLabel(student.normalizedGrade)
    : (student.grade ?? "—");
  const classText = student.normalizedClassNo !== null
    ? `${student.normalizedClassNo} 班`
    : (student.schoolClass ?? "");

  const longPress = () => {
    const text = `${student.name} · ${gradeText} ${classText}`;
    Taro.setClipboardData({ data: text }).then(() => {
      Taro.showToast({ title: "已复制", icon: "success", duration: 1500 });
    });
  };

  return (
    <View className="student-card" onLongPress={longPress}>
      <View className="student-card-row">
        <View className="student-avatar"><Text className="student-avatar-text">{initial}</Text></View>
        <View className="student-info">
          <Text className="student-name">{student.name}</Text>
          <Text className="student-grade">{gradeText} {classText}</Text>
        </View>
      </View>
      <View className="student-meta">
        <Text className="student-campus">{student.campusName}</Text>
        <Text className="student-sales">顾问：{student.salesUserNickname ?? "未分配"}</Text>
      </View>
    </View>
  );
}
