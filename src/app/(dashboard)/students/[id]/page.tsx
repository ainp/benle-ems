"use client";

import { useEffect, useState, use } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  ArrowLeft, User, BookOpen, ShoppingCart, Clock, CalendarCheck, Award, Banknote,
} from "lucide-react";
import { format } from "date-fns";
import { formatMoney } from "@/lib/money";
import { getGradeDisplay } from "@/lib/grade-data";
import type { StudentDetail } from "./student-detail-types";
import { StudentDepositsTab } from "./student-deposits-tab";
import { StudentOrdersTab } from "./student-orders-tab";
import { StudentAttendanceTab } from "./student-attendance-tab";

export default function StudentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const [student, setStudent] = useState<StudentDetail | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function load() {
      const res = await fetch(`/api/students/${id}`);
      const json = await res.json();
      if (json.success) setStudent(json.data);
      setLoading(false);
    }
    load();
  }, [id]);

  if (loading) return <div className="flex h-[50vh] items-center justify-center text-muted-foreground">加载中...</div>;
  if (!student) return <div className="flex h-[50vh] items-center justify-center text-muted-foreground">学生不存在</div>;

  return (
    <div className="space-y-6">
      {/* 顶栏 */}
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" onClick={() => router.back()}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div>
          <h1 className="text-2xl font-semibold">{student.name}</h1>
          <p className="text-sm text-muted-foreground">
            {student.campus.name}
            {student.mobile && ` · ${student.mobile}`}
          </p>
        </div>
      </div>

      <Tabs defaultValue="info">
        <TabsList className="flex-wrap">
          <TabsTrigger value="info" className="gap-1.5"><User className="h-4 w-4" />基本信息</TabsTrigger>
          <TabsTrigger value="lead" className="gap-1.5"><BookOpen className="h-4 w-4" />线索</TabsTrigger>
          <TabsTrigger value="class-hours" className="gap-1.5"><Clock className="h-4 w-4" />课时余额</TabsTrigger>
          <TabsTrigger value="orders" className="gap-1.5"><ShoppingCart className="h-4 w-4" />订单</TabsTrigger>
          <TabsTrigger value="attendance" className="gap-1.5"><CalendarCheck className="h-4 w-4" />考勤</TabsTrigger>
          <TabsTrigger value="deposits" className="gap-1.5"><Banknote className="h-4 w-4" />定金</TabsTrigger>
          <TabsTrigger value="badges" className="gap-1.5"><Award className="h-4 w-4" />勋章</TabsTrigger>
        </TabsList>

        <TabsContent value="info">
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
        </TabsContent>

        <TabsContent value="lead">
          {student.lead ? (
            <Card>
              <CardHeader><CardTitle className="text-base">线索信息</CardTitle></CardHeader>
              <CardContent className="space-y-3 text-sm">
                <InfoRow label="课程顾问" value={student.lead.salesUser?.nickname || "-"} />
                <InfoRow label="来源渠道" value={student.lead.channel || "-"} />
                <InfoRow label="沟通次数" value={String(student.lead.followUps.length)} />
                <InfoRow label="到访次数" value={String(student.lead.visits.length)} />
                <Button variant="outline" size="sm" onClick={() => router.push(`/marketing/${student.lead!.id}`)}>
                  查看线索详情
                </Button>
              </CardContent>
            </Card>
          ) : (
            <p className="py-8 text-center text-muted-foreground">暂无关联线索</p>
          )}
        </TabsContent>

        <TabsContent value="class-hours">
          {student.classHours.length > 0 ? (
            <div className="grid gap-3 md:grid-cols-2">
              {student.classHours.map((ch) => (
                <Card key={ch.id}>
                  <CardContent className="p-4 space-y-2 text-sm">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">{ch.course?.name || ch.rootCategory?.name || "未知课程"}</span>
                      <Badge variant="secondary">{ch.seasonTag || "-"}</Badge>
                    </div>
                    <Separator />
                    <InfoRow label="总课时" value={`${ch.period} 节`} />
                    <InfoRow label="剩余课时" value={`${ch.periodRemains} 节`} />
                    <InfoRow label="总学费" value={formatMoney(ch.tuition)} />
                    <InfoRow label="剩余学费" value={formatMoney(ch.tuitionRemains)} />
                    <InfoRow label="单价" value={formatMoney(ch.unitPrice)} />
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : (
            <p className="py-8 text-center text-muted-foreground">暂无课时记录</p>
          )}
        </TabsContent>

        <TabsContent value="orders">
          <StudentOrdersTab orders={student.orders} />
        </TabsContent>

        <TabsContent value="attendance">
          <StudentAttendanceTab attendances={student.attendances} />
        </TabsContent>

        <TabsContent value="deposits">
          <StudentDepositsTab studentId={id} campusId={student.campus.id} />
        </TabsContent>

        <TabsContent value="badges">
          {student.badgeRecords.length > 0 ? (
            <div className="grid gap-3 md:grid-cols-3">
              {student.badgeRecords.map((badge) => (
                <Card key={badge.id}>
                  <CardContent className="p-4 text-sm">
                    <div className="flex items-center gap-2">
                      <Award className="h-5 w-5 text-amber-500" />
                      <span className="font-medium">{badge.name}</span>
                    </div>
                    {badge.categoryName && (
                      <p className="mt-1 text-xs text-muted-foreground">{badge.categoryName}</p>
                    )}
                    {badge.description && (
                      <p className="mt-1 text-xs">{badge.description}</p>
                    )}
                    <p className="mt-2 text-xs text-muted-foreground">
                      {format(new Date(badge.createdAt), "yyyy-MM-dd")}
                    </p>
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : (
            <p className="py-8 text-center text-muted-foreground">暂无勋章记录</p>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

function InfoRow({ label, value, children }: { label: string; value?: string; children?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-muted-foreground">{label}</span>
      {children || <span>{value}</span>}
    </div>
  );
}
