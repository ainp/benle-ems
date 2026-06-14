"use client";

import { type CSSProperties } from "react";
import type { UseFormReturn, FieldErrors } from "react-hook-form";
import { Loader2 } from "lucide-react";
import type { SignAgreementPublicInput } from "@/schemas/promotion";
import { SignaturePad } from "./signature-pad";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface SignFormProps {
  form: UseFormReturn<SignAgreementPublicInput>;
  submitting: boolean;
  onSubmit: (data: SignAgreementPublicInput) => void;
  onInvalid: (errors: FieldErrors<SignAgreementPublicInput>) => void;
  handleSignature: (dataUrl: string) => void;
  /** staggered 进场动效起始序号（接在 page 的品牌头/只读信息卡之后）*/
  startIndex?: number;
}

const RELATIONS = ["父亲", "母亲", "爷爷", "奶奶", "外公", "外婆", "其他"];

/**
 * 公共签约表单（监护人信息 + 学员补充信息 + 电子签名 + 提交）。两个签约页共用。
 * 字段 id（parentName/parentIdNo/parentMobile/parentRelation/studentGender/signatureData 等）
 * 是 useSignForm.onInvalid scrollIntoView 的锚点，结构调整时务必原样保留（lessons #293）。
 */
export function SignForm({
  form,
  submitting,
  onSubmit,
  onInvalid,
  handleSignature,
  startIndex = 0,
}: SignFormProps) {
  const { register, watch, setValue, handleSubmit, formState } = form;
  const { errors } = formState;
  const fade = (i: number) => ({ "--index": startIndex + i }) as CSSProperties;

  return (
    <form onSubmit={handleSubmit(onSubmit, onInvalid)} className="space-y-4">
      {/* 监护人信息 */}
      <Card className="animate-fade-up" style={fade(0)}>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">监护人信息</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div>
            <Label htmlFor="parentName">姓名 *</Label>
            <Input id="parentName" {...register("parentName")} placeholder="请输入监护人姓名" />
            {errors.parentName && (
              <p className="mt-1 text-xs text-destructive">{errors.parentName.message}</p>
            )}
          </div>
          <div>
            <Label htmlFor="parentIdNo">身份证号 *</Label>
            <Input id="parentIdNo" {...register("parentIdNo")} placeholder="请输入身份证号" />
            {errors.parentIdNo && (
              <p className="mt-1 text-xs text-destructive">{errors.parentIdNo.message}</p>
            )}
          </div>
          <div>
            <Label htmlFor="parentMobile">手机号 *</Label>
            <Input
              id="parentMobile"
              type="tel"
              {...register("parentMobile")}
              placeholder="请输入手机号"
            />
            {errors.parentMobile && (
              <p className="mt-1 text-xs text-destructive">{errors.parentMobile.message}</p>
            )}
          </div>
          <div>
            <Label htmlFor="parentRelation">与学员关系 *</Label>
            <Select
              value={watch("parentRelation")}
              onValueChange={(v) => setValue("parentRelation", v, { shouldValidate: true })}
            >
              <SelectTrigger id="parentRelation">
                <SelectValue placeholder="请选择" />
              </SelectTrigger>
              <SelectContent>
                {RELATIONS.map((r) => (
                  <SelectItem key={r} value={r}>
                    {r}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {errors.parentRelation && (
              <p className="mt-1 text-xs text-destructive">{errors.parentRelation.message}</p>
            )}
          </div>
          <div>
            <Label htmlFor="parentAddress">地址</Label>
            <Input
              id="parentAddress"
              {...register("parentAddress")}
              placeholder="省市区 + 详细地址"
            />
          </div>
        </CardContent>
      </Card>

      {/* 学员补充信息 */}
      <Card className="animate-fade-up" style={fade(1)}>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">学员补充信息</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div>
            <Label htmlFor="studentGender">性别</Label>
            <Select
              value={watch("studentGender")?.toString() ?? ""}
              onValueChange={(v) => setValue("studentGender", Number(v))}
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
            <Input id="studentBirthday" type="date" {...register("studentBirthday")} />
          </div>
          <div>
            <Label htmlFor="studentGrade">年级</Label>
            <Input id="studentGrade" {...register("studentGrade")} placeholder="如：一年级" />
          </div>
          <div>
            <Label htmlFor="studentSchool">学校</Label>
            <Input id="studentSchool" {...register("studentSchool")} placeholder="如：珠海吉莲小学" />
          </div>
        </CardContent>
      </Card>

      {/* 电子签名 */}
      <Card className="animate-fade-up" style={fade(2)}>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">电子签名 *</CardTitle>
        </CardHeader>
        <CardContent id="signatureData">
          <SignaturePad onSignatureChange={handleSignature} />
          {errors.signatureData && (
            <p className="mt-2 text-xs text-destructive">{errors.signatureData.message}</p>
          )}
        </CardContent>
      </Card>

      {/* 提交 */}
      <div className="animate-fade-up space-y-2" style={fade(3)}>
        <Button
          type="submit"
          disabled={submitting}
          className="h-12 w-full text-base transition active:scale-[0.98]"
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
        <p className="text-center text-xs text-muted-foreground">
          签署即表示您已阅读并同意培训服务合同条款
        </p>
      </div>
    </form>
  );
}
