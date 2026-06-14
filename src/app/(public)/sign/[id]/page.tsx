"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { useParams } from "next/navigation";
import { toast } from "sonner";
import type { SignAgreementPublicInput } from "@/schemas/promotion";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useSignForm } from "../_components/use-sign-form";
import { SignForm } from "../_components/sign-form";
import { SignShell } from "../_components/sign-shell";
import { SignLoading, SignNotFound, SignSuccess } from "../_components/sign-states";

/** 金额（分）→ 元显示 */
function fmtMoney(cents: number | null | undefined) {
  if (!cents) return "0.00";
  return (cents / 100).toFixed(2);
}

// 合同详情返回数据的类型
interface AgreementDetail {
  id: string;
  status: number;
  agreementNo: string;
  studentName: string | null;
  courseName: string | null;
  seasonTag: string | null;
  totalPeriod: number | null;
  totalAmount: number | null;
  materialFee: number | null;
  sequenceNo: number;
  signedAt: string | null;
  message?: string;
  order: {
    no: string;
    campus: {
      name: string;
      contractCompanyName: string | null;
      contractAddress: string | null;
      contractPhone: string | null;
    };
    student: {
      name: string;
      gender: number | null;
      birthday: string | null;
      detail: {
        grade: string | null;
        campusSchool: { schoolDict: { name: string } } | null;
      } | null;
    };
  };
}

export default function SignPage() {
  const { id } = useParams<{ id: string }>();
  const [agreement, setAgreement] = useState<AgreementDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [signed, setSigned] = useState(false);
  const { form, handleSignature, onInvalid } = useSignForm();

  // 加载合同详情
  useEffect(() => {
    if (!id) return;
    fetch(`/api/sign/${id}`)
      .then((r) => r.json())
      .then((j) => {
        if (!j.success) {
          toast.error(j.error?.message || "加载失败");
          return;
        }
        setAgreement(j.data);

        // 已签署
        if (j.data.status === 1) {
          setSigned(true);
          return;
        }

        // 预填学生信息
        const student = j.data.order?.student;
        if (student) {
          // DB 1男/2女 → 签署表单 0女/1男 转码（详见 sign/order/[orderId]/page.tsx 完整注释）
          if (student.gender === 1) form.setValue("studentGender", 1);
          else if (student.gender === 2) form.setValue("studentGender", 0);
          if (student.birthday) form.setValue("studentBirthday", student.birthday.split("T")[0]);
          if (student.detail?.grade) form.setValue("studentGrade", student.detail.grade);
          if (student.detail?.campusSchool?.schoolDict?.name) {
            form.setValue("studentSchool", student.detail.campusSchool.schoolDict.name);
          }
        }
      })
      .catch(() => toast.error("网络错误"))
      .finally(() => setLoading(false));
  }, [id, form]);

  const onSubmit = async (data: SignAgreementPublicInput) => {
    setSubmitting(true);
    try {
      const res = await fetch(`/api/sign/${id}`, {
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
      toast.success("签署成功");
    } catch {
      toast.error("网络错误，请重试");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <SignLoading />;
  if (!agreement) return <SignNotFound message="合同不存在或已失效" />;
  if (signed) {
    return <SignSuccess title="合同已签署" items={[`合同编号：${agreement.agreementNo}`]} />;
  }

  const campus = agreement.order.campus;

  return (
    <SignShell companyName={campus.contractCompanyName || campus.name}>
      {/* 合同信息（只读） */}
      <Card className="animate-fade-up" style={{ "--index": 1 } as CSSProperties}>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">合同信息</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <div className="flex justify-between">
            <span className="text-muted-foreground">合同编号</span>
            <span className="tabular text-xs">{agreement.agreementNo}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">学员姓名</span>
            <span>{agreement.studentName}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">课程名称</span>
            <span>{agreement.courseName}</span>
          </div>
          {agreement.seasonTag && (
            <div className="flex justify-between">
              <span className="text-muted-foreground">学期</span>
              <span>{agreement.seasonTag}</span>
            </div>
          )}
          <div className="flex justify-between">
            <span className="text-muted-foreground">课时数</span>
            <span>
              <span className="tabular">{agreement.totalPeriod}</span> 课时
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">培训费</span>
            <span className="font-semibold">
              <span className="tabular">{fmtMoney(agreement.totalAmount)}</span> 元
            </span>
          </div>
          {!!agreement.materialFee && (
            <div className="flex justify-between">
              <span className="text-muted-foreground">材料费</span>
              <span>
                <span className="tabular">{fmtMoney(agreement.materialFee)}</span> 元
              </span>
            </div>
          )}
          <div className="flex justify-between">
            <span className="text-muted-foreground">培训地点</span>
            <span className="max-w-[200px] text-right">{campus.contractAddress || campus.name}</span>
          </div>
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
