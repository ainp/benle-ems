"use client";

import { useEffect, useState, useRef, useCallback, use } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { ArrowLeft, User, BookOpen, ShoppingCart, Clock, CalendarCheck, Award, Banknote, QrCode, CheckCircle, Loader2, ArrowRightLeft, Target } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { format } from "date-fns";
import { formatMoney } from "@/lib/money";
import { getGradeDisplay } from "@/lib/grade-data";
import { getChannelLabel } from "@/app/(dashboard)/marketing/lead-form-fields";
import { useRoleName } from "@/hooks/use-role-names";
import { useAuth } from "@/hooks/use-auth";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import type { StudentDetail } from "./student-detail-types";
import { StudentDepositsTab } from "./student-deposits-tab";
import { StudentOrdersTab } from "./student-orders-tab";
import { StudentAttendanceTab } from "./student-attendance-tab";
import { TabClassHours } from "./tab-class-hours";
import { TransferCampusDialog } from "./transfer-campus-dialog";
import { ROLES } from "@/lib/permissions";

export default function StudentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const salesRoleName = useRoleName("sales");
  const { roles } = useAuth();
  const canTransferCampus = roles.some((r) => r === ROLES.SUPER_ADMIN || r === ROLES.CAMPUS_ADMIN);
  const [transferOpen, setTransferOpen] = useState(false);
  const [student, setStudent] = useState<StudentDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  // 家长微信绑定（服务号）
  const [parentQrOpen, setParentQrOpen] = useState(false);
  const [parentQrUrl, setParentQrUrl] = useState<string | null>(null);
  const [parentBound, setParentBound] = useState(false);
  const [parentQrLoading, setParentQrLoading] = useState(false);
  const [parentUnbinding, setParentUnbinding] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval>>(null);
  // 家长小程序绑定
  const [miniBindStatus, setMiniBindStatus] = useState<"loading" | "no_member" | "unbound" | "bound">("loading");
  const [miniBindMobile, setMiniBindMobile] = useState("");
  const [miniBindLoading, setMiniBindLoading] = useState(false);

  // 加载小程序绑定状态
  const loadMiniBindStatus = useCallback(async () => {
    try {
      const res = await fetch(`/api/students/${id}/mini-bindstatus`);
      const json = await res.json();
      if (json.success) {
        setMiniBindStatus(json.data.status);
        setMiniBindMobile(json.data.mobile || "");
      }
    } catch { /* ignore */ }
  }, [id]);

  useEffect(() => {
    loadMiniBindStatus();
  }, [loadMiniBindStatus]);

  // 创建家长账号
  async function handleCreateMember() {
    setMiniBindLoading(true);
    try {
      const res = await fetch(`/api/students/${id}/create-member`, { method: "POST" });
      const json = await res.json();
      if (json.success) {
        await loadMiniBindStatus();
      }
    } finally {
      setMiniBindLoading(false);
    }
  }

  // 解绑小程序
  async function handleMiniUnbind() {
    if (!confirm("确定解绑家长小程序？解绑后家长需要重新在小程序中登录绑定。")) return;
    setMiniBindLoading(true);
    try {
      const res = await fetch(`/api/students/${id}/mini-unbind`, { method: "POST" });
      const json = await res.json();
      if (json.success) {
        await loadMiniBindStatus();
      }
    } finally {
      setMiniBindLoading(false);
    }
  }

  const loadStudent = useCallback(async () => {
    try {
      const res = await fetch(`/api/students/${id}`);
      const json = await res.json();
      if (res.status === 200 && json.success) {
        setStudent(json.data);
        setLoadError(null);
      } else if (res.status === 404) {
        setStudent(null);
        setLoadError(null);
      } else {
        setLoadError(json.error?.message || `加载失败 (HTTP ${res.status})`);
      }
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "网络错误");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadStudent();
  }, [loadStudent]);

  // 页面加载后检查家长绑定状态
  const checkParentBound = useCallback(async () => {
    try {
      const res = await fetch(`/api/students/${id}/parent-bindqr`);
      const json = await res.json();
      if (json.success && json.data.bound) {
        setParentBound(true);
        return true;
      }
    } catch { /* ignore */ }
    return false;
  }, [id]);

  useEffect(() => {
    checkParentBound();
  }, [checkParentBound]);

  // 弹窗打开时轮询绑定状态
  useEffect(() => {
    if (parentQrOpen && parentQrUrl && !parentBound) {
      pollRef.current = setInterval(async () => {
        const bound = await checkParentBound();
        if (bound) {
          setParentQrUrl(null);
          if (pollRef.current) clearInterval(pollRef.current);
          // 绑定成功后延迟 2 秒自动关闭弹窗
          setTimeout(() => setParentQrOpen(false), 2000);
        }
      }, 3000);
    }
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, [parentQrOpen, parentQrUrl, parentBound, checkParentBound]);

  // 生成绑定/换绑二维码（forceNew=true 时强制生成新码，用于换绑）
  async function handleParentBind(forceNew = false) {
    setParentQrLoading(true);
    setParentQrOpen(true);
    try {
      const res = await fetch(`/api/students/${id}/parent-bindqr`);
      const json = await res.json();
      if (json.success) {
        if (json.data.bound && !forceNew) {
          setParentBound(true);
          setParentQrUrl(null);
        } else {
          // 换绑模式或未绑定：显示二维码
          if (forceNew && json.data.bound) {
            // 已绑定但要换绑：先解绑再生成新码
            await fetch(`/api/students/${id}/parent-unbind`, { method: "POST" });
            const res2 = await fetch(`/api/students/${id}/parent-bindqr`);
            const json2 = await res2.json();
            if (json2.success) {
              setParentBound(false);
              setParentQrUrl(json2.data.qrcodeUrl);
            }
          } else {
            setParentBound(false);
            setParentQrUrl(json.data.qrcodeUrl);
          }
        }
      }
    } finally {
      setParentQrLoading(false);
    }
  }

  async function handleParentUnbind() {
    if (!confirm("确定解绑家长微信？解绑后将无法接收考勤、补课等通知。")) return;
    setParentUnbinding(true);
    try {
      const res = await fetch(`/api/students/${id}/parent-unbind`, { method: "POST" });
      const json = await res.json();
      if (json.success) {
        setParentBound(false);
      }
    } finally {
      setParentUnbinding(false);
    }
  }

  if (loading) return <div className="flex h-[50vh] items-center justify-center text-muted-foreground">加载中...</div>;
  if (loadError) return <div className="flex h-[50vh] items-center justify-center text-destructive">加载失败：{loadError}</div>;
  if (!student) return <div className="flex h-[50vh] items-center justify-center text-muted-foreground">学生不存在</div>;

  return (
    <div className="space-y-6">
      {/* 顶栏 */}
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" onClick={() => router.back()}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="flex-1">
          <h1 className="text-2xl font-semibold">{student.name}</h1>
          <p className="text-sm text-muted-foreground">
            {student.campus.name}
            {student.mobile && ` · ${student.mobile}`}
          </p>
        </div>
        {canTransferCampus && (
          <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setTransferOpen(true)}>
            <ArrowRightLeft className="h-4 w-4" />转校区
          </Button>
        )}
      </div>

      {canTransferCampus && (
        <TransferCampusDialog
          open={transferOpen}
          onOpenChange={setTransferOpen}
          studentId={student.id}
          studentName={student.name}
          fromCampusName={student.campus.name}
          onSuccess={loadStudent}
        />
      )}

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
                <Separator />
                <InfoRow label="家长通知">
                  {parentBound ? (
                    <span className="flex items-center gap-2">
                      <span className="flex items-center gap-1 text-xs text-green-600">
                        <CheckCircle className="h-3.5 w-3.5" />已绑定
                      </span>
                      <Button variant="outline" size="sm" className="h-6 text-xs px-2" onClick={() => handleParentBind(true)}>
                        换绑
                      </Button>
                      <Button variant="ghost" size="sm" className="h-6 text-xs px-2 text-destructive" onClick={handleParentUnbind} disabled={parentUnbinding}>
                        解绑
                      </Button>
                    </span>
                  ) : (
                    <Button variant="outline" size="sm" className="h-7 text-xs gap-1" onClick={() => handleParentBind()}>
                      <QrCode className="h-3.5 w-3.5" />绑定微信接收通知
                    </Button>
                  )}
                </InfoRow>
                <InfoRow label="小程序">
                  {miniBindStatus === "loading" ? (
                    <span className="text-xs text-muted-foreground">加载中...</span>
                  ) : miniBindStatus === "no_member" ? (
                    <span className="flex items-center gap-2">
                      <span className="text-xs text-amber-600">⚠️ 无家长账号</span>
                      {student.mobile ? (
                        <Button variant="outline" size="sm" className="h-6 text-xs px-2" onClick={handleCreateMember} disabled={miniBindLoading}>
                          创建家长账号
                        </Button>
                      ) : (
                        <span className="text-xs text-muted-foreground">请先填写学生手机号</span>
                      )}
                    </span>
                  ) : miniBindStatus === "unbound" ? (
                    <span className="flex items-center gap-2 text-xs text-muted-foreground">
                      ⚪ 未绑定
                      {miniBindMobile && <span>· 请家长用手机号 {miniBindMobile} 在小程序登录</span>}
                    </span>
                  ) : (
                    <span className="flex items-center gap-2">
                      <span className="flex items-center gap-1 text-xs text-green-600">
                        <CheckCircle className="h-3.5 w-3.5" />已绑定
                      </span>
                      <Button variant="ghost" size="sm" className="h-6 text-xs px-2 text-destructive" onClick={handleMiniUnbind} disabled={miniBindLoading}>
                        解绑
                      </Button>
                    </span>
                  )}
                </InfoRow>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="lead">
          {student.lead ? (
            <Card>
              <CardHeader><CardTitle className="text-base">线索信息</CardTitle></CardHeader>
              <CardContent className="space-y-3 text-sm">
                <InfoRow label={salesRoleName} value={student.lead.salesUser?.nickname || "-"} />
                <InfoRow label="来源渠道" value={getChannelLabel(student.lead.channel)} />
                <InfoRow label="沟通次数" value={String(student.lead.followUps.length)} />
                <InfoRow label="到访次数" value={String(student.lead.visits.length)} />
                <Button variant="outline" size="sm" onClick={() => router.push(`/marketing/${student.lead!.id}`)}>
                  查看线索详情
                </Button>
              </CardContent>
            </Card>
          ) : (
            <EmptyState size="sm" icon={Target} title="暂无关联线索" />
          )}
        </TabsContent>

        <TabsContent value="class-hours">
          <TabClassHours studentId={id} classHours={student.classHours} onRefresh={loadStudent} />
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
            <EmptyState size="sm" icon={Award} title="暂无勋章记录" />
          )}
        </TabsContent>
      </Tabs>

      {/* 家长微信绑定二维码弹窗 */}
      <Dialog open={parentQrOpen} onOpenChange={setParentQrOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>家长微信绑定</DialogTitle>
          </DialogHeader>
          {parentQrLoading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : parentBound ? (
            <div className="flex flex-col items-center gap-3 py-8">
              <CheckCircle className="h-12 w-12 text-green-500" />
              <p className="text-sm font-medium">家长已绑定微信</p>
              <p className="text-xs text-muted-foreground">考勤结果、补课安排等通知将自动推送</p>
            </div>
          ) : parentQrUrl ? (
            <div className="flex flex-col items-center gap-3">
              <p className="text-sm text-muted-foreground">请家长用微信扫描下方二维码关注服务号</p>
              <img src={parentQrUrl} alt="家长绑定二维码" className="w-64 h-64" />
              <p className="text-xs text-muted-foreground">扫码关注后即可接收考勤、补课等通知</p>
            </div>
          ) : (
            <p className="py-8 text-center text-muted-foreground">生成二维码失败，请重试</p>
          )}
        </DialogContent>
      </Dialog>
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
