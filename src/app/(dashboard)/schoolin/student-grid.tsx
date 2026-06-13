"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { EmptyState } from "@/components/ui/empty-state";
import { Network, ListTree } from "lucide-react";
import { gradeLabel } from "@/lib/school-class-normalize";

interface StudentBrief {
  id: string;
  name: string;
  grade: string | null;
  schoolClass: string | null;
  normalizedGrade: number | null;
  normalizedClassNo: number | null;
  campusName: string;
  salesUserNickname: string | null;
}

interface StudentGridProps {
  schoolDictId: string | null;
  selectedGrade: number | null;
  selectedClassNo: number | null;
}

export function StudentGrid({ schoolDictId, selectedGrade, selectedClassNo }: StudentGridProps) {
  const [data, setData] = useState<{
    sameClass: StudentBrief[];
    otherClasses: StudentBrief[];
    sameClassTotal: number;
    otherClassesTotal: number;
  } | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!schoolDictId) {
      setData(null);
      return;
    }
    setLoading(true);
    const params = new URLSearchParams({ schoolDictId, page: "1", pageSize: "60" });
    params.set("grade", selectedGrade === null ? "null" : String(selectedGrade));
    params.set("classNo", selectedClassNo === null ? "null" : String(selectedClassNo));
    fetch(`/api/admin/schoolin/classmates?${params}`)
      .then((r) => r.json())
      .then((j) => j.success && setData(j.data))
      .finally(() => setLoading(false));
  }, [schoolDictId, selectedGrade, selectedClassNo]);

  if (!schoolDictId) {
    return (
      <div className="flex h-full flex-1 items-center justify-center bg-muted/20">
        <EmptyState
          icon={Network}
          title="校英 SchoolIn"
          description={
            <>
              通过同校同班关系拓客 — 先在左侧选择学校，再选具体班级查看所有同学。
              <span className="mt-2 block text-xs">
                本功能跨校区、跨销售展示全公司学生（不暴露家长 PII），如需联系学生家长，请通过卡片上的「课程顾问」内部协作。
              </span>
            </>
          }
        />
      </div>
    );
  }
  if (selectedGrade === null && selectedClassNo === null && !data) {
    return (
      <div className="flex h-full flex-1 items-center justify-center bg-muted/20">
        <EmptyState icon={ListTree} title="请选择一个班级" description="在中间列点选具体班级，即可查看该班同学与同校其他班" />
      </div>
    );
  }

  return (
    <div className="flex h-full flex-1 flex-col overflow-y-auto bg-muted/20">
      {loading && <div className="p-6 text-center text-xs text-muted-foreground">加载中...</div>}
      {!loading && data && (
        <>
          <Section title={`同班同学 (${data.sameClassTotal})`} students={data.sameClass} emptyHint="该班暂无其他学生" />
          {selectedGrade !== null && selectedClassNo !== null && (
            <Section
              title={`同校其他班 (${data.otherClassesTotal})`}
              students={data.otherClasses}
              emptyHint="同校其他班暂无学生"
            />
          )}
        </>
      )}
    </div>
  );
}

function Section({ title, students, emptyHint }: { title: string; students: StudentBrief[]; emptyHint: string }) {
  return (
    <div className="border-b p-4 last:border-b-0">
      <h4 className="mb-3 text-sm font-semibold">{title}</h4>
      {students.length === 0 ? (
        <p className="text-xs text-muted-foreground">{emptyHint}</p>
      ) : (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {students.map((s) => <StudentCard key={s.id} student={s} />)}
        </div>
      )}
    </div>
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
  return (
    <div className="rounded-lg border bg-card p-3">
      <div className="flex items-center gap-2">
        <Avatar className="h-9 w-9"><AvatarFallback>{initial}</AvatarFallback></Avatar>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{student.name}</p>
          <p className="truncate text-[11px] text-muted-foreground">{gradeText} {classText}</p>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1">
        <Badge variant="outline" className="text-[10px]">{student.campusName}</Badge>
      </div>
      <p className="mt-1 text-[10px] text-muted-foreground">
        课程顾问：{student.salesUserNickname ?? "未分配"}
      </p>
    </div>
  );
}
