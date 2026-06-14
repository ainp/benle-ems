"use client";

import { useCallback } from "react";
import { useForm, type FieldErrors } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { signAgreementPublicSchema, type SignAgreementPublicInput } from "@/schemas/promotion";

/**
 * 公共签约表单 hook —— 两个签约页（sign/[id] 与 sign/order/[orderId]）共用。
 * 封装 useForm + handleSignature + onInvalid，原为两页各自重复的逻辑。
 *
 * ⚠️ onInvalid 是 lessons #293 的核心修复，绝不可省：RHF 校验失败默认只 focus 原生 input，
 * 但「与学员关系」是 Radix Select、电子签名是 canvas，均非 register 控件无法被聚焦，且错误红字
 * 在页面上方、提交按钮在底部 → 用户点了既无 toast 也不滚动会误以为按钮失灵。必须显式 toast +
 * scrollIntoView，依赖各字段在 DOM 上的 id 锚点（见 sign-form.tsx 的字段 id）。
 */
export function useSignForm() {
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

  const handleSignature = useCallback(
    (dataUrl: string) => {
      form.setValue("signatureData", dataUrl, { shouldValidate: true });
    },
    [form]
  );

  const onInvalid = useCallback((errors: FieldErrors<SignAgreementPublicInput>) => {
    const fieldOrder: (keyof SignAgreementPublicInput)[] = [
      "parentName",
      "parentIdNo",
      "parentMobile",
      "parentRelation",
      "signatureData",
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
  }, []);

  return { form, handleSignature, onInvalid };
}
