"use client";

import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";
import { useCampusStore } from "@/hooks/use-campus";
import type { CourseOption, GoodsOption, DepositRow, DiscountPolicyOption, PriceResult } from "./types";
import { useOrderItems } from "./use-order-items";

export function useCreateOrder() {
  const router = useRouter();
  const { mutate } = useMutation();
  const { campusId } = useCampusStore();
  const [courses, setCourses] = useState<CourseOption[]>([]);
  const [goodsList, setGoodsList] = useState<GoodsOption[]>([]);
  const [priceTier, setPriceTier] = useState(1);
  const [studentId, setStudentId] = useState("");
  const [availableDeposits, setAvailableDeposits] = useState<DepositRow[]>([]);
  const [selectedDepositIds, setSelectedDepositIds] = useState<string[]>([]);
  const [discountPolicies, setDiscountPolicies] = useState<DiscountPolicyOption[]>([]);
  const [selectedPolicyIds, setSelectedPolicyIds] = useState<string[]>([]);
  const [customPolicyAmounts, setCustomPolicyAmounts] = useState<Record<string, number>>({});
  const [remark, setRemark] = useState("");
  const [priceResult, setPriceResult] = useState<PriceResult | null>(null);
  const [calcLoading, setCalcLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const clearPrice = useCallback(() => setPriceResult(null), []);
  const orderItems = useOrderItems(courses, goodsList, priceTier, clearPrice);

  useEffect(() => {
    setStudentId("");
    setPriceResult(null);
    orderItems.resetItems();
    setAvailableDeposits([]);
    setSelectedDepositIds([]);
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
    fetch("/api/discount-policies?simple=true").then((r) => r.json()).then((j) => {
      if (j.success) setDiscountPolicies(j.data);
    });
  }, []);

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
      items: orderItems.items.map((i) => ({ skuId: i.skuId, quantity: i.quantity })),
      goodsItems: orderItems.goodsItems.map((i) => ({ goodsId: i.goodsId, quantity: i.quantity })),
      depositIds: selectedDepositIds.length > 0 ? selectedDepositIds : undefined,
      discountPolicyIds: selectedPolicyIds.length > 0 ? selectedPolicyIds : [],
      discountPolicyAmounts: Object.keys(amountsInFen).length > 0 ? amountsInFen : undefined,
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
    if (result) { toast.success("订单创建成功"); router.push("/orders"); }
    else toast.error("创建失败");
  }

  // 当前订单中所有课程项的 period 列表（用于前端禁用非年报政策）
  const itemPeriods = orderItems.items.map((i) => i.period);

  // 课程项变化时，自动取消不再可用的 scope=1 政策（非特殊定价）
  useEffect(() => {
    const hasAnnual = orderItems.items.some((i) => i.period >= 160);
    if (!hasAnnual && selectedPolicyIds.length > 0) {
      const invalidIds = discountPolicies
        .filter((p) => p.type !== 2 && p.scope === 1 && selectedPolicyIds.includes(p.id))
        .map((p) => p.id);
      if (invalidIds.length > 0) {
        setSelectedPolicyIds((prev) => prev.filter((id) => !invalidIds.includes(id)));
        setPriceResult(null);
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderItems.items.length]);

  return {
    router, campusId, courses, goodsList, priceTier,
    studentId, setStudentId,
    items: orderItems.items, goodsItems: orderItems.goodsItems,
    availableDeposits, selectedDepositIds,
    discountPolicies, selectedPolicyIds, itemPeriods, customPolicyAmounts,
    remark, setRemark,
    priceResult, setPriceResult, calcLoading, submitting,
    selectedDepositTotal, hasItems: orderItems.hasItems, rawTotal: orderItems.rawTotal,
    addItem: orderItems.addItem, removeItem: orderItems.removeItem,
    addGoodsItem: orderItems.addGoodsItem, removeGoodsItem: orderItems.removeGoodsItem,
    updateGoodsQuantity: orderItems.updateGoodsQuantity,
    toggleDeposit, togglePolicy, updateCustomAmount, calcPrice, handleSubmit,
  };
}
