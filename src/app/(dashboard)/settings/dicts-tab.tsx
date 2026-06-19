"use client";
import { SchoolDictSection } from "./school-dict-section";

// 「通用字典」子 tab 已移除：其唯一内容 class_level（课程级别）已统一归并到「课程管理 → 课程级别」维护，
// 避免同一字典在两处重复展示造成混乱。字典管理仅保留学校字典。
export function DictsTab() {
  return (
    <div className="h-full flex flex-col">
      <div className="flex-1 min-h-0">
        <SchoolDictSection />
      </div>
    </div>
  );
}
