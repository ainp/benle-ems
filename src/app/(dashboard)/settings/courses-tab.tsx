"use client";

import { CoursesCategorySection } from "./courses-category-section";
import { CoursesLevelSection } from "./courses-level-section";
import { CoursesListSection } from "./courses-list-section";

export function CoursesTab() {
  return (
    <div className="h-full flex flex-col gap-6">
      <CoursesCategorySection />
      <CoursesLevelSection />
      <CoursesListSection />
    </div>
  );
}
