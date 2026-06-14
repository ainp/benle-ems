"use client";

import { useEffect, useState, useCallback } from "react";
import { useParams } from "next/navigation";
import { useForm, type FieldErrors } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { signAgreementPublicSchema, type SignAgreementPublicInput } from "@/schemas/promotion";
import { SignaturePad } from "./signature-pad";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CheckCircle2, FileText, Loader2 } from "lucide-react";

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

  const form = useForm<SignAgreementPublicInput>({
    resolver: zodResolver(signAgreementPublicSchema),
    defaultValues: {
      parentName: "",
      parentIdNo: "",
      parentMobile: "",
      parentAddress: "",
      parentRelation: "",
      studentGrade: "",
      studentSchool: "",
      signatureData: "",
    },
  });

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

  const handleSignature = useCallback(
    (dataUrl: string) => {
      form.setValue("signatureData", dataUrl, { shouldValidate: true });
    },
    [form]
  );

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

  // 校验失败回调：toast 提示 + 滚动到首个错误字段（与整单签署页同一修复，见 sign/order/[orderId]）。
  const onInvalid = (errors: FieldErrors<SignAgreementPublicInput>) => {
    const fieldOrder: (keyof SignAgreementPublicInput)[] = [
      "parentName", "parentIdNo", "parentMobile", "parentRelation", "signatureData",
    ];
    const firstKey =
      fieldOrder.find((k) => errors[k]) ??
      (Object.keys(errors)[0] as keyof SignAgreementPublicInput | undefined);
    const rawMsg = firstKey ? errors[firstKey]?.message : undefined;
    toast.error(typeof rawMsg === "string" && rawMsg ? rawMsg : "请完善必填项后再提交");
    if (firstKey) {
      const el = document.getElementById(firstKey as string);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        if (typeof (el as HTMLElement).focus === "function") (el as HTMLElement).focus();
      }
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
      </div>
    );
  }

  if (!agreement) {
    return (
      <div className="flex items-center justify-center min-h-screen text-gray-500">
        合同不存在或已失效
      </div>
    );
  }

  // 已签署状态
  if (signed) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen p-6 text-center">
        <CheckCircle2 className="h-16 w-16 text-green-500 mb-4" />
        <h1 className="text-xl font-semibold mb-2">合同已签署</h1>
        <p className="text-gray-500">
          合同编号：{agreement.agreementNo}
        </p>
      </div>
    );
  }

  const campus = agreement.order.campus;

  return (
    <div className="max-w-lg mx-auto p-4 pb-8 space-y-4">
      {/* 标题 */}
      <div className="text-center py-4">
        <FileText className="h-10 w-10 mx-auto text-primary mb-2" />
        <h1 className="text-lg font-bold">培训服务合同签署</h1>
        <p className="text-xs text-gray-500 mt-1">{campus.contractCompanyName || campus.name}</p>
      </div>

      {/* 合同信息（只读） */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">合同信息</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <div className="flex justify-between">
            <span className="text-gray-500">合同编号</span>
            <span className="font-mono text-xs">{agreement.agreementNo}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-500">学员姓名</span>
            <span>{agreement.studentName}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-500">课程名称</span>
            <span>{agreement.courseName}</span>
          </div>
          {agreement.seasonTag && (
            <div className="flex justify-between">
              <span className="text-gray-500">学期</span>
              <span>{agreement.seasonTag}</span>
            </div>
          )}
          <div className="flex justify-between">
            <span className="text-gray-500">课时数</span>
            <span>{agreement.totalPeriod} 课时</span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-500">培训费</span>
            <span className="font-semibold">{fmtMoney(agreement.totalAmount)} 元</span>
          </div>
          {!!agreement.materialFee && (
            <div className="flex justify-between">
              <span className="text-gray-500">材料费</span>
              <span>{fmtMoney(agreement.materialFee)} 元</span>
            </div>
          )}
          <div className="flex justify-between">
            <span className="text-gray-500">培训地点</span>
            <span className="text-right max-w-[200px]">{campus.contractAddress || campus.name}</span>
          </div>
        </CardContent>
      </Card>

      {/* 签署表单 */}
      <form onSubmit={form.handleSubmit(onSubmit, onInvalid)} className="space-y-4">
        {/* 监护人信息 */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">监护人信息</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div>
              <Label htmlFor="parentName">姓名 *</Label>
              <Input id="parentName" {...form.register("parentName")} placeholder="请输入监护人姓名" />
              {form.formState.errors.parentName && (
                <p className="text-xs text-red-500 mt-1">{form.formState.errors.parentName.message}</p>
              )}
            </div>
            <div>
              <Label htmlFor="parentIdNo">身份证号 *</Label>
              <Input id="parentIdNo" {...form.register("parentIdNo")} placeholder="请输入身份证号" />
              {form.formState.errors.parentIdNo && (
                <p className="text-xs text-red-500 mt-1">{form.formState.errors.parentIdNo.message}</p>
              )}
            </div>
            <div>
              <Label htmlFor="parentMobile">手机号 *</Label>
              <Input id="parentMobile" {...form.register("parentMobile")} type="tel" placeholder="请输入手机号" />
              {form.formState.errors.parentMobile && (
                <p className="text-xs text-red-500 mt-1">{form.formState.errors.parentMobile.message}</p>
              )}
            </div>
            <div>
              <Label htmlFor="parentRelation">与学员关系 *</Label>
              <Select
                value={form.watch("parentRelation")}
                onValueChange={(v) => form.setValue("parentRelation", v, { shouldValidate: true })}
              >
                <SelectTrigger id="parentRelation">
                  <SelectValue placeholder="请选择" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="父亲">父亲</SelectItem>
                  <SelectItem value="母亲">母亲</SelectItem>
                  <SelectItem value="爷爷">爷爷</SelectItem>
                  <SelectItem value="奶奶">奶奶</SelectItem>
                  <SelectItem value="外公">外公</SelectItem>
                  <SelectItem value="外婆">外婆</SelectItem>
                  <SelectItem value="其他">其他</SelectItem>
                </SelectContent>
              </Select>
              {form.formState.errors.parentRelation && (
                <p className="text-xs text-red-500 mt-1">{form.formState.errors.parentRelation.message}</p>
              )}
            </div>
            <div>
              <Label htmlFor="parentAddress">地址</Label>
              <Input id="parentAddress" {...form.register("parentAddress")} placeholder="省市区 + 详细地址" />
            </div>
          </CardContent>
        </Card>

        {/* 学员补充信息 */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">学员补充信息</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div>
              <Label>性别</Label>
              <Select
                value={form.watch("studentGender")?.toString() ?? ""}
                onValueChange={(v) => form.setValue("studentGender", Number(v))}
              >
                <SelectTrigger id="studentGender">
                  <SelectValue placeholder="请选择" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">男</SelectItem>
                  <SelectItem value="0">女</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="studentBirthday">出生日期</Label>
              <Input id="studentBirthday" type="date" {...form.register("studentBirthday")} />
            </div>
            <div>
              <Label htmlFor="studentGrade">年级</Label>
              <Input id="studentGrade" {...form.register("studentGrade")} placeholder="如：一年级" />
            </div>
            <div>
              <Label htmlFor="studentSchool">学校</Label>
              <Input id="studentSchool" {...form.register("studentSchool")} placeholder="如：珠海吉莲小学" />
            </div>
          </CardContent>
        </Card>

        {/* 电子签名 */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">电子签名 *</CardTitle>
          </CardHeader>
          <CardContent id="signatureData">
            <SignaturePad onSignatureChange={handleSignature} />
            {form.formState.errors.signatureData && (
              <p className="text-xs text-red-500 mt-2">{form.formState.errors.signatureData.message}</p>
            )}
          </CardContent>
        </Card>

        {/* 提交 */}
        <Button
          type="submit"
          className="w-full h-12 text-base"
          disabled={submitting}
        >
          {submitting ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              提交中...
            </>
          ) : (
            "确认签署"
          )}
        </Button>

        <p className="text-xs text-gray-400 text-center">
          签署即表示您已阅读并同意培训服务合同条款
        </p>
      </form>
    </div>
  );
}
