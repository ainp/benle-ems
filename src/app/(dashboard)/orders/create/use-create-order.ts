"use client";

import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";
import { useCampusStore } from "@/hooks/use-campus";
import type { CourseOption, GoodsOption, DepositRow, PriceResult } from "./types";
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
  const [promotionCode, setPromotionCode] = useState("");
  const [adjustPrice, setAdjustPrice] = useState("");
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
  }, []);

  function toggleDeposit(depositId: string) {
    setSelectedDepositIds((prev) =>
      prev.includes(depositId) ? prev.filter((id) => id !== depositId) : [...prev, depositId]
    );
    setPriceResult(null);
  }

  const selectedDepositTotal = availableDeposits
    .filter((d) => selectedDepositIds.includes(d.id))
    .reduce((s, d) => s + d.amount, 0);

  function buildPayload() {
    return {
      studentId, campusId,
      items: orderItems.items.map((i) => ({ skuId: i.skuId, quantity: i.quantity })),
      goodsItems: orderItems.goodsItems.map((i) => ({ goodsId: i.goodsId, quantity: i.quantity })),
      depositIds: selectedDepositIds.length > 0 ? selectedDepositIds : undefined,
      promotionCode: promotionCode || undefined,
      adjustPrice: adjustPrice ? Math.round(Number(adjustPrice) * 100) : 0,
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

  return {
    router, campusId, courses, goodsList, priceTier,
    studentId, setStudentId,
    items: orderItems.items, goodsItems: orderItems.goodsItems,
    availableDeposits, selectedDepositIds,
    promotionCode, setPromotionCode, adjustPrice, setAdjustPrice, remark, setRemark,
    priceResult, setPriceResult, calcLoading, submitting,
    selectedDepositTotal, hasItems: orderItems.hasItems, rawTotal: orderItems.rawTotal,
    addItem: orderItems.addItem, removeItem: orderItems.removeItem,
    addGoodsItem: orderItems.addGoodsItem, removeGoodsItem: orderItems.removeGoodsItem,
    updateGoodsQuantity: orderItems.updateGoodsQuantity,
    toggleDeposit, calcPrice, handleSubmit,
  };
}
