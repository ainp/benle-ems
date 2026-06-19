"use client";

import { CoursesCategorySection } from "./courses-category-section";
import { CoursesLevelSection } from "./courses-level-section";
import { CoursesListSection } from "./courses-list-section";
import { MissingTierBBanner } from "./missing-tier-b-banner";

export function CoursesTab() {
  return (
    <div className="h-full flex flex-col gap-6">
      <MissingTierBBanner />
      {/* 课程分类（宽 2/3）与课程级别（窄 1/3）并排：级别逻辑上隶属课程，且极少修改，收窄为辅面板 */}
      <div className="grid shrink-0 grid-cols-1 items-start gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <CoursesCategorySection />
        </div>
        <div className="lg:col-span-1">
          <CoursesLevelSection />
        </div>
      </div>
      <CoursesListSection />
    </div>
  );
}
