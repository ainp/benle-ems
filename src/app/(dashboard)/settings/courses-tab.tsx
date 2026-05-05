"use client";

import { CoursesCategorySection } from "./courses-category-section";
import { CoursesLevelSection } from "./courses-level-section";
import { CoursesListSection } from "./courses-list-section";
import { MissingTierBBanner } from "./missing-tier-b-banner";

export function CoursesTab() {
  return (
    <div className="h-full flex flex-col gap-6">
      <MissingTierBBanner />
      <CoursesCategorySection />
      <CoursesLevelSection />
      <CoursesListSection />
    </div>
  );
}
