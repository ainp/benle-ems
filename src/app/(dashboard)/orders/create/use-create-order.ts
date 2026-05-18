"use client";

import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";
import { useCampusStore } from "@/hooks/use-campus";
import { useOrderDraft } from "@/hooks/use-order-draft";
import { collectAutoRenewalPolicyIds } from "@/lib/discount";
import type { CourseOption, GoodsOption, DepositRow, DiscountPolicyOption, PriceResult } from "./types";
import { useOrderItems } from "./use-order-items";

export interface RenewEligibilityState {
  autoBusinessType: "new" | "renew";
  perCategory: Array<{
    categoryId: string;
    categoryName: string;
    result: {
      eligible: boolean;
      rollingHours: number;
      seasonalHours: number;
      rollingThreshold: number;
      seasonalThreshold: number;
      triggeredBy: "rolling" | "seasonal" | null;
    };
  }>;
}

export function useCreateOrder() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const transferId = searchParams.get("transferId") ?? null;
  const { mutate } = useMutation();
  const { campusId } = useCampusStore();
  // 从草稿恢复表单状态（Tab 切换后保留填写内容）
  const draft = useOrderDraft.getState();
  const [courses, setCourses] = useState<CourseOption[]>([]);
  const [goodsList, setGoodsList] = useState<GoodsOption[]>([]);
  const [priceTier, setPriceTier] = useState(1);
  const [studentId, setStudentId] = useState(() => draft.hasDraft ? draft.studentId : "");
  const [availableDeposits, setAvailableDeposits] = useState<DepositRow[]>([]);
  const [selectedDepositIds, setSelectedDepositIds] = useState<string[]>(() => draft.hasDraft ? draft.selectedDepositIds : []);
  const [discountPolicies, setDiscountPolicies] = useState<DiscountPolicyOption[]>([]);
  const [selectedPolicyIds, setSelectedPolicyIds] = useState<string[]>(() => draft.hasDraft ? draft.selectedPolicyIds : []);
  const [customPolicyAmounts, setCustomPolicyAmounts] = useState<Record<string, number>>(() => draft.hasDraft ? draft.customPolicyAmounts : {});
  const [remark, setRemark] = useState(() => draft.hasDraft ? draft.remark : "");
  const [priceResult, setPriceResult] = useState<PriceResult | null>(null);
  const [calcLoading, setCalcLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // 业务类型（招新/续费）：系统自动判定 + 销售可手动覆盖
  const [renewEligibility, setRenewEligibility] = useState<RenewEligibilityState | null>(null);
  const [businessTypeOverride, setBusinessTypeOverride] = useState<"new" | "renew" | null>(null);
  const [businessTypeOverrideReason, setBusinessTypeOverrideReason] = useState("");
  const effectiveBusinessType: "new" | "renew" = useMemo(
    () => businessTypeOverride ?? renewEligibility?.autoBusinessType ?? "new",
    [businessTypeOverride, renewEligibility],
  );

  const clearPrice = useCallback(() => setPriceResult(null), []);
  // 从草稿恢复课程项和商品项（通过 useState 初始值，无闪烁）
  const orderItems = useOrderItems(
    courses, goodsList, priceTier, clearPrice,
    draft.hasDraft ? draft.items : undefined,
    draft.hasDraft ? draft.goodsItems : undefined,
  );
  // 标记是否为草稿恢复中（避免 campusId effect 清空已恢复的数据）
  const restoringRef = useRef(draft.hasDraft);
  // 标记订单已提交成功（阻止 cleanup 重新保存草稿）
  const submittedRef = useRef(false);

  // 草稿自动保存：组件卸载时保存当前表单状态
  const stateRef = useRef({ studentId, remark, selectedDepositIds, selectedPolicyIds, customPolicyAmounts });
  stateRef.current = { studentId, remark, selectedDepositIds, selectedPolicyIds, customPolicyAmounts };
  const itemsRef = useRef(orderItems.items);
  itemsRef.current = orderItems.items;
  const goodsItemsRef = useRef(orderItems.goodsItems);
  goodsItemsRef.current = orderItems.goodsItems;

  useEffect(() => {
    return () => {
      // 订单已提交成功，不保存草稿
      if (submittedRef.current) return;
      // 组件卸载时保存草稿（仅在有实质内容时）
      const s = stateRef.current;
      const hasContent = s.studentId || s.remark || itemsRef.current.length > 0 || goodsItemsRef.current.length > 0;
      if (hasContent) {
        useOrderDraft.getState().saveDraft({
          studentId: s.studentId,
          remark: s.remark,
          items: itemsRef.current,
          goodsItems: goodsItemsRef.current,
          selectedDepositIds: s.selectedDepositIds,
          selectedPolicyIds: s.selectedPolicyIds,
          customPolicyAmounts: s.customPolicyAmounts,
        });
      }
    };
  }, []);

  useEffect(() => {
    // 草稿恢复期间：跳过重置，但仍加载 priceTier
    if (restoringRef.current) {
      restoringRef.current = false;
      useOrderDraft.getState().clearDraft();
    } else {
      setStudentId("");
      setPriceResult(null);
      orderItems.resetItems();
      setAvailableDeposits([]);
      setSelectedDepositIds([]);
    }
    if (campusId) {
      fetch("/api/campuses?simple=true").then((r) => r.json()).then((j) => {
        if (j.success) {
          const c = j.data.find((item: { id: string; priceTier?: number }) => item.id === campusId);
          setPriceTier(c?.priceTier ?? 1);
        }
      }).catch(() => {});
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campusId]);

  useEffect(() => {
    setAvailableDeposits([]);
    setSelectedDepositIds([]);
    if (studentId) {
      fetch(`/api/deposits?studentId=${studentId}&available=true`).then((r) => r.json()).then((j) => {
        if (j.success) setAvailableDeposits(j.data);
      });
    }
  }, [studentId]);

  useEffect(() => {
    fetch("/api/courses?simple=true").then((r) => r.json()).then((j) => {
      if (j.success) setCourses(j.data);
    });
    fetch("/api/goods?simple=true").then((r) => r.json()).then((j) => {
      if (j.success) setGoodsList(j.data);
    });
  }, []);

  // 业务类型变化时重新加载政策列表（仅展示当前业务类型对应的政策）
  useEffect(() => {
    fetch(`/api/discount-policies?simple=true&businessType=${effectiveBusinessType}`)
      .then((r) => r.json())
      .then((j) => { if (j.success) setDiscountPolicies(j.data); });
    // 切换业务类型时清空已选政策（避免跨类型残留）
    setSelectedPolicyIds([]);
    setCustomPolicyAmounts({});
    setPriceResult(null);
  }, [effectiveBusinessType]);

  // 学生 + items 变化时自动判定业务类型（系统侧）
  // 用 skuKey（稳定字符串）做依赖，避免 items 数组对象引用每次新建触发死循环 effect
  const skuKey = orderItems.items.map((i) => i.skuId).filter(Boolean).sort().join(",");
  useEffect(() => {
    if (!studentId || skuKey === "") {
      setRenewEligibility(null);
      setBusinessTypeOverride(null);
      setBusinessTypeOverrideReason("");
      return;
    }
    const qs = new URLSearchParams({ studentId });
    skuKey.split(",").forEach((id) => qs.append("skuIds", id));
    fetch(`/api/orders/renew-eligibility?${qs.toString()}`)
      .then((r) => r.json())
      .then((j) => {
        if (j.success) {
          setRenewEligibility({
            autoBusinessType: j.data.businessType,
            perCategory: j.data.perCategory,
          });
        }
      })
      .catch(() => {});
  }, [studentId, skuKey]);

  function overrideBusinessType(target: "new" | "renew" | null, reason: string) {
    if (target == null) {
      setBusinessTypeOverride(null);
      setBusinessTypeOverrideReason("");
      return;
    }
    if (target === renewEligibility?.autoBusinessType) {
      setBusinessTypeOverride(null);
      setBusinessTypeOverrideReason("");
      return;
    }
    setBusinessTypeOverride(target);
    setBusinessTypeOverrideReason(reason);
  }

  function toggleDeposit(depositId: string) {
    setSelectedDepositIds((prev) =>
      prev.includes(depositId) ? prev.filter((id) => id !== depositId) : [...prev, depositId]
    );
    setPriceResult(null);
  }

  function togglePolicy(policyId: string) {
    setSelectedPolicyIds((prev) => {
      // 互斥：点击已选中的取消，点击其他的切换
      if (prev.includes(policyId)) {
        setCustomPolicyAmounts((a) => { const n = { ...a }; delete n[policyId]; return n; });
        return [];
      }
      // 清除之前选中的自定义金额
      setCustomPolicyAmounts({});
      return [policyId];
    });
    setPriceResult(null);
  }

  function updateCustomAmount(policyId: string, amount: number) {
    setCustomPolicyAmounts((prev) => ({ ...prev, [policyId]: amount }));
    setPriceResult(null);
  }

  const selectedDepositTotal = availableDeposits
    .filter((d) => selectedDepositIds.includes(d.id))
    .reduce((s, d) => s + d.amount, 0);

  function buildPayload() {
    // 自定义金额：元→分
    const amountsInFen: Record<string, number> = {};
    for (const [id, yuan] of Object.entries(customPolicyAmounts)) {
      if (yuan > 0 && selectedPolicyIds.includes(id)) {
        amountsInFen[id] = Math.round(yuan * 100);
      }
    }
    return {
      studentId, campusId,
      items: orderItems.items.map((i) => ({
        skuId: i.skuId,
        quantity: i.quantity,
        periods: i.periods.map((p) => ({
          seqNo: p.seqNo,
          season: p.season,
          seasonYear: p.seasonYear,
          classId: p.classId,
        })),
      })),
      goodsItems: orderItems.goodsItems.map((i) => ({ goodsId: i.goodsId, quantity: i.quantity })),
      depositIds: selectedDepositIds.length > 0 ? selectedDepositIds : undefined,
      discountPolicyIds: selectedPolicyIds.length > 0 ? selectedPolicyIds : [],
      discountPolicyAmounts: Object.keys(amountsInFen).length > 0 ? amountsInFen : undefined,
      transferIds: transferId ? [transferId] : undefined,
      // 业务类型 + 覆盖原因（仅手动覆盖时随单提交）
      businessType: effectiveBusinessType,
      businessTypeOverrideReason: businessTypeOverride != null ? businessTypeOverrideReason : undefined,
    };
  }

  async function calcPrice() {
    if (!studentId || !campusId || !orderItems.hasItems) {
      toast.error("请选择学生并添加课程或商品"); return;
    }
    setCalcLoading(true);
    try {
      const res = await fetch("/api/orders/calc-price", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildPayload()),
      });
      const json = await res.json();
      if (json.success) setPriceResult(json.data);
      else toast.error(json.error?.message || "计算失败");
    } catch { toast.error("网络错误"); }
    finally { setCalcLoading(false); }
  }

  async function handleSubmit() {
    if (!studentId || !campusId || !orderItems.hasItems) {
      toast.error("请填写完整信息"); return;
    }
    setSubmitting(true);
    const result = await mutate("/api/orders", "POST", { ...buildPayload(), remark: remark || undefined });
    setSubmitting(false);
    if (!result) return;
    submittedRef.current = true;
    useOrderDraft.getState().clearDraft();
    toast.success("订单创建成功");
    router.push(`/orders/${(result as { id: string }).id}?pay=1`);
  }

  // 订单中是否含招新优惠 SKU（决定 scope=1 政策是否可选）
  const hasAnnualItem = orderItems.items.some((i) => i.isAnnualPlan === true);
  // 续费业务订单下由 SKU 绑定自动激活的续费政策 ID（销售不可改）
  const autoRenewalPolicyIds = useMemo(
    () => collectAutoRenewalPolicyIds(orderItems.items),
    [orderItems.items],
  );

  // 课程项变化时：
  //   ① 取消不再可用的 scope=1 政策（无招新优惠 SKU 时招新政策失效）
  //   ② 续费业务下自动同步 selectedPolicyIds 包含所有 autoRenewalPolicyIds（销售不可手取消）
  useEffect(() => {
    // ① 清理无效的 scope=1 招新政策
    const invalidIds = discountPolicies
      .filter((p) => {
        if (!selectedPolicyIds.includes(p.id)) return false;
        if (p.type === 2) return false; // 特殊定价不受 scope 过滤
        if (p.scope === 1 && !hasAnnualItem) return true;
        return false;
      })
      .map((p) => p.id);

    // ② 续费政策自动追加 / 清理（只在续费业务订单下生效）
    let next = selectedPolicyIds.filter((id) => !invalidIds.includes(id));
    if (effectiveBusinessType === "renew") {
      const toAdd = autoRenewalPolicyIds.filter((id) => !next.includes(id));
      if (toAdd.length > 0) next = [...next, ...toAdd];
      // 清理已不在 autoRenewalPolicyIds 中、但又是 type=3 续费的（SKU 已被删）
      next = next.filter((id) => {
        const p = discountPolicies.find((x) => x.id === id);
        if (p?.type === 3 && !autoRenewalPolicyIds.includes(id)) return false;
        return true;
      });
    } else {
      // 招新业务订单下清掉所有 type=3 续费政策（防止业务类型切换残留）
      next = next.filter((id) => {
        const p = discountPolicies.find((x) => x.id === id);
        return p?.type !== 3;
      });
    }

    if (next.length !== selectedPolicyIds.length
        || next.some((id, i) => id !== selectedPolicyIds[i])) {
      setSelectedPolicyIds(next);
      setPriceResult(null);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderItems.items.length, hasAnnualItem, autoRenewalPolicyIds.join(","), effectiveBusinessType]);

  return {
    router, campusId, courses, goodsList, priceTier, transferId,
    studentId, setStudentId,
    items: orderItems.items, goodsItems: orderItems.goodsItems,
    availableDeposits, selectedDepositIds,
    discountPolicies, selectedPolicyIds, hasAnnualItem, autoRenewalPolicyIds, customPolicyAmounts,
    remark, setRemark,
    priceResult, setPriceResult, calcLoading, submitting,
    selectedDepositTotal, hasItems: orderItems.hasItems, rawTotal: orderItems.rawTotal,
    addItem: orderItems.addItem, removeItem: orderItems.removeItem, updateItemQuantity: orderItems.updateItemQuantity,
    updatePeriod: orderItems.updatePeriod,
    updateItemStartPoint: orderItems.updateItemStartPoint,
    addGoodsItem: orderItems.addGoodsItem, removeGoodsItem: orderItems.removeGoodsItem,
    updateGoodsQuantity: orderItems.updateGoodsQuantity,
    toggleDeposit, togglePolicy, updateCustomAmount, calcPrice, handleSubmit,
    // 业务类型
    renewEligibility, effectiveBusinessType,
    businessTypeOverride, businessTypeOverrideReason, overrideBusinessType,
  };
}
