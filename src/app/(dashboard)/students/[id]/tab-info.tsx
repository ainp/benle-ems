"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { format } from "date-fns";
import { getGradeDisplay } from "@/lib/grade-data";
import { InfoRow } from "./info-row";
import type { StudentDetail } from "./types";

// 基本信息 Tab：学生信息 + 家长与学校
export function TabInfo({ student }: { student: StudentDetail }) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card>
        <CardHeader><CardTitle className="text-base">学生信息</CardTitle></CardHeader>
        <CardContent className="space-y-3 text-sm">
          <InfoRow label="姓名" value={student.name} />
          <InfoRow label="昵称" value={student.nickname || "-"} />
          <InfoRow label="手机号" value={student.mobile || "-"} />
          <InfoRow label="性别" value={student.gender === 1 ? "男" : student.gender === 2 ? "女" : "-"} />
          <InfoRow label="生日" value={student.birthday ? format(new Date(student.birthday), "yyyy-MM-dd") : "-"} />
          <InfoRow label="标签">
            <div className="flex flex-wrap gap-1">
              {student.tags.length > 0
                ? student.tags.map((t) => <Badge key={t.id} variant="secondary">{t.tag}</Badge>)
                : "-"}
            </div>
          </InfoRow>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="text-base">家长与学校</CardTitle></CardHeader>
        <CardContent className="space-y-3 text-sm">
          <InfoRow label="家长姓名" value={student.detail?.parentName || "-"} />
          <InfoRow label="关系" value={student.detail?.parentRelation || "-"} />
          <InfoRow label="家长职业" value={student.detail?.parentProfession || "-"} />
          <InfoRow label="学校" value={student.detail?.campusSchool ? `${student.detail.campusSchool.schoolDict.name}（${student.detail.campusSchool.schoolDict.level} · ${student.detail.campusSchool.schoolDict.district}）` : "-"} />
          <InfoRow label="年级" value={student.detail?.grade ? getGradeDisplay(student.detail.grade) : "-"} />
          <InfoRow label="班级" value={student.detail?.schoolClass || "-"} />
          <InfoRow label="住宅小区" value={student.detail?.detailAddress || "-"} />
          <InfoRow label="微信" value={student.detail?.wechatId || "-"} />
        </CardContent>
      </Card>
    </div>
  );
}
