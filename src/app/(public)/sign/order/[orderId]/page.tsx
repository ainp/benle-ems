"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { useParams } from "next/navigation";
import { toast } from "sonner";
import type { SignAgreementPublicInput } from "@/schemas/promotion";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useSignForm } from "../../_components/use-sign-form";
import { SignForm } from "../../_components/sign-form";
import { SignShell } from "../../_components/sign-shell";
import { SignLoading, SignNotFound, SignSuccess } from "../../_components/sign-states";

/** 金额（分）→ 元显示 */
function fmtMoney(cents: number | null | undefined) {
  if (!cents) return "0.00";
  return (cents / 100).toFixed(2);
}

interface OrderSignData {
  id: string;
  no: string;
  signed?: boolean;
  message?: string;
  campus: {
    name: string;
    contractCompanyName: string | null;
    contractAddress: string | null;
    contractPhone: string | null;
  };
  student: {
    name: string;
    mobile: string | null;
    gender: number | null;
    birthday: string | null;
    detail: {
      grade: string | null;
      parentName: string | null;
      parentIdNo: string | null;
      parentRelation: string | null;
      detailAddress: string | null;
      campusSchool: { schoolDict: { name: string } } | null;
    } | null;
  };
  items: {
    id: string;
    courseName: string;
    seasonTag: string | null;
    period: number;
    payPrice: number;
  }[];
}

export default function SignOrderPage() {
  const { orderId } = useParams<{ orderId: string }>();
  const [order, setOrder] = useState<OrderSignData | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [signed, setSigned] = useState(false);
  const [resultCount, setResultCount] = useState(0);
  const { form, handleSignature, onInvalid } = useSignForm();

  // 加载订单签署信息
  useEffect(() => {
    if (!orderId) return;
    fetch(`/api/sign/order/${orderId}`)
      .then((r) => r.json())
      .then((j) => {
        if (!j.success) {
          toast.error(j.error?.message || "加载失败");
          return;
        }

        // 已签署
        if (j.data.signed) {
          setSigned(true);
          setOrder(j.data);
          return;
        }

        setOrder(j.data);
        const student = j.data.student;
        const detail = student?.detail;

        // 预填监护人信息（从 StudentDetail 回填）
        if (detail?.parentName) form.setValue("parentName", detail.parentName);
        if (detail?.parentIdNo) form.setValue("parentIdNo", detail.parentIdNo);
        if (detail?.parentRelation) form.setValue("parentRelation", detail.parentRelation);
        if (detail?.detailAddress) form.setValue("parentAddress", detail.detailAddress);
        if (student?.mobile) form.setValue("parentMobile", student.mobile);

        // 预填学生信息
        // ⚠️ 两套性别编码：DB/全系统 student.gender = 1男/2女（见 schemas/student.ts、学生列表/详情）；
        // 签署表单 studentGender = 0女/1男（与 Agreement 快照 + 合同 PDF 渲染一致，且只进快照不写回
        // student.gender，故签署侧编码保持不动）。预填必须转码，否则 DB 女(2) 越界卡 max(1) 致整单签不了、
        // 男(1) 仅因数值巧合而碰对。
        if (student?.gender === 1) form.setValue("studentGender", 1);      // DB 男(1) → 表单 男(1)
        else if (student?.gender === 2) form.setValue("studentGender", 0); // DB 女(2) → 表单 女(0)
        // DB gender=0/null（未设）不预填，留空由家长自选
        if (student?.birthday) {
          form.setValue("studentBirthday", student.birthday.split("T")[0]);
        }
        if (detail?.grade) form.setValue("studentGrade", detail.grade);
        if (detail?.campusSchool?.schoolDict?.name) {
          form.setValue("studentSchool", detail.campusSchool.schoolDict.name);
        }
      })
      .catch(() => toast.error("网络错误"))
      .finally(() => setLoading(false));
  }, [orderId, form]);

  const onSubmit = async (data: SignAgreementPublicInput) => {
    setSubmitting(true);
    try {
      const res = await fetch(`/api/sign/order/${orderId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const j = await res.json();
      if (!j.success) {
        toast.error(j.error?.message || "提交失败");
        return;
      }
      setSigned(true);
      setResultCount(j.data.agreementCount || 0);
      toast.success("签署成功");
    } catch {
      toast.error("网络错误，请重试");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <SignLoading />;
  if (!order) return <SignNotFound message="订单不存在或已失效" />;
  if (signed) {
    const items: string[] = [];
    if (resultCount > 0) items.push(`已自动生成 ${resultCount} 份合规合同`);
    items.push(`订单号：${order.no || order.id}`);
    return <SignSuccess title="合同已签署" items={items} />;
  }

  const campus = order.campus;
  const totalPeriod = order.items.reduce((sum, it) => sum + it.period, 0);
  const totalAmount = order.items.reduce((sum, it) => sum + it.payPrice, 0);

  return (
    <SignShell companyName={campus.contractCompanyName || campus.name}>
      {/* 订单课程信息（只读） */}
      <Card className="animate-fade-up" style={{ "--index": 1 } as CSSProperties}>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">课程信息</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div className="flex justify-between">
            <span className="text-muted-foreground">学员姓名</span>
            <span>{order.student.name}</span>
          </div>
          {order.items.map((item) => (
            <div key={item.id} className="space-y-1 rounded-md bg-muted p-2">
              <div className="flex justify-between">
                <span className="font-medium">{item.courseName}</span>
                {item.seasonTag && (
                  <span className="text-xs text-muted-foreground">{item.seasonTag}</span>
                )}
              </div>
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>
                  <span className="tabular">{item.period}</span> 课时
                </span>
                <span>
                  <span className="tabular">{fmtMoney(item.payPrice)}</span> 元
                </span>
              </div>
            </div>
          ))}
          <div className="flex justify-between border-t pt-1 font-medium">
            <span>合计</span>
            <span>
              <span className="tabular">{totalPeriod}</span> 课时 /{" "}
              <span className="tabular">{fmtMoney(totalAmount)}</span> 元
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">培训地点</span>
            <span className="max-w-[200px] text-right">{campus.contractAddress || campus.name}</span>
          </div>
          <p className="text-xs text-muted-foreground">
            * 系统将按合规要求（≤40课时/≤5000元/≤3个月）自动拆分为多份合同
          </p>
        </CardContent>
      </Card>

      <SignForm
        form={form}
        submitting={submitting}
        onSubmit={onSubmit}
        onInvalid={onInvalid}
        handleSignature={handleSignature}
        startIndex={2}
      />
    </SignShell>
  );
}
