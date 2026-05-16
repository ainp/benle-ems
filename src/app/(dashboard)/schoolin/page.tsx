"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { History } from "lucide-react";
import { SchoolPicker } from "./school-picker";
import { ClassList } from "./class-list";
import { StudentGrid } from "./student-grid";

/**
 * 校英 SchoolIn 主页 — 三栏式
 * 左：学校选择 | 中：班级列表 | 右：同班 + 同校其他班
 * URL 同步：schoolDictId / grade / classNo
 */
export default function SchoolInPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { can } = useAuth();

  const [schoolDictId, setSchoolDictId] = useState<string | null>(searchParams.get("schoolDictId"));
  const [grade, setGrade] = useState<number | null>(parseUrlInt(searchParams.get("grade")));
  const [classNo, setClassNo] = useState<number | null>(parseUrlInt(searchParams.get("classNo")));

  // 状态变化时同步 URL（便于分享/书签）
  useEffect(() => {
    const params = new URLSearchParams();
    if (schoolDictId) params.set("schoolDictId", schoolDictId);
    if (grade !== null) params.set("grade", String(grade));
    if (classNo !== null) params.set("classNo", String(classNo));
    const url = params.toString() ? `/schoolin?${params}` : "/schoolin";
    router.replace(url, { scroll: false });
  }, [schoolDictId, grade, classNo, router]);

  const handleSelectSchool = useCallback((id: string) => {
    setSchoolDictId(id);
    setGrade(null);
    setClassNo(null);
  }, []);

  const handleSelectClass = useCallback((g: number | null, c: number | null) => {
    setGrade(g);
    setClassNo(c);
  }, []);

  return (
    <div className="flex h-[calc(100vh-3.5rem)] flex-col overflow-hidden">
      {can("settings:read") && (
        <div className="flex items-center justify-end border-b bg-card px-3 py-1.5">
          <Link href="/schoolin/audit">
            <Button variant="ghost" size="sm" className="h-7 text-xs">
              <History className="mr-1 h-3.5 w-3.5" />审计日志
            </Button>
          </Link>
        </div>
      )}
      <div className="flex flex-1 overflow-hidden">
        <SchoolPicker selectedSchoolDictId={schoolDictId} onSelect={handleSelectSchool} />
        <ClassList
          schoolDictId={schoolDictId}
          selectedGrade={grade}
          selectedClassNo={classNo}
          onSelect={handleSelectClass}
        />
        <StudentGrid schoolDictId={schoolDictId} selectedGrade={grade} selectedClassNo={classNo} />
      </div>
    </div>
  );
}

function parseUrlInt(raw: string | null): number | null {
  if (raw === null || raw === "" || raw === "null") return null;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) ? n : null;
}
