/**
 * 校英 SchoolIn 第一级：选学校
 */

import { useState, useEffect, useCallback } from "react";
import { View, Text, Input, ScrollView } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { request } from "../../utils/request";
import type { SchoolItem } from "../../utils/schoolin";
import "./schoolin.scss";

export default function SchoolPickerPage() {
  const [keyword, setKeyword] = useState("");
  const [schools, setSchools] = useState<SchoolItem[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (kw: string) => {
    setLoading(true);
    const params = new URLSearchParams({ page: "1", pageSize: "50" });
    if (kw.trim()) params.set("keyword", kw.trim());
    const res = await request<SchoolItem[]>({
      url: `/api/wechat/mini/schoolin/schools?${params}`,
    });
    if (res.success && Array.isArray(res.data)) {
      setSchools(res.data);
    }
    setLoading(false);
  }, []);

  useDidShow(() => { void load(keyword); });

  // keyword 变化时 debounce 重拉
  useEffect(() => {
    const timer = setTimeout(() => void load(keyword), 300);
    return () => clearTimeout(timer);
  }, [keyword, load]);

  const goClassList = (school: SchoolItem) => {
    Taro.navigateTo({
      url: `/pages/schoolin/class-list?schoolDictId=${school.schoolDictId}&schoolName=${encodeURIComponent(school.name)}`,
    });
  };

  const ownSchools = schools.filter((s) => s.inOwnCampus);
  const otherSchools = schools.filter((s) => !s.inOwnCampus);

  return (
    <View className="schoolin-page">
      <View className="search-bar">
        <Input
          className="search-input"
          value={keyword}
          onInput={(e) => setKeyword(e.detail.value)}
          placeholder="搜索学校名"
          confirmType="search"
        />
      </View>

      <ScrollView scrollY className="school-list">
        {loading && <View className="loading-text">加载中...</View>}
        {!loading && schools.length === 0 && (
          <View className="empty-text">无匹配学校</View>
        )}

        {ownSchools.length > 0 && (
          <>
            <View className="section-title">本校区生源</View>
            {ownSchools.map((s) => (
              <SchoolRow key={s.schoolDictId} school={s} onClick={() => goClassList(s)} />
            ))}
          </>
        )}

        {otherSchools.length > 0 && (
          <>
            {ownSchools.length > 0 && <View className="section-title">其他学校</View>}
            {otherSchools.map((s) => (
              <SchoolRow key={s.schoolDictId} school={s} onClick={() => goClassList(s)} />
            ))}
          </>
        )}
      </ScrollView>
    </View>
  );
}

function SchoolRow({ school, onClick }: { school: SchoolItem; onClick: () => void }) {
  return (
    <View className="school-row" onClick={onClick}>
      <View className="school-row-main">
        <Text className="school-name">{school.name}</Text>
        <Text className="school-meta">{school.city}·{school.district}·{school.level}</Text>
      </View>
      <View className="school-row-right">
        <Text className="student-count">{school.studentCount}</Text>
        <Text className="student-count-hint">学生</Text>
      </View>
    </View>
  );
}
