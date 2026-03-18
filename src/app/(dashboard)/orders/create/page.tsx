"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ArrowLeft } from "lucide-react";
import { StudentCombobox } from "@/components/student-combobox";
import { CourseItemsCard } from "./course-items-card";
import { GoodsItemsCard } from "./goods-items-card";
import { DepositCard } from "./deposit-card";
import { PriceSummaryCard } from "./price-summary-card";
import { useCreateOrder } from "./use-create-order";

export default function CreateOrderPage() {
  const {
    router, campusId,
    courses, goodsList, priceTier,
    studentId, setStudentId,
    items, goodsItems,
    availableDeposits, selectedDepositIds,
    promotionCode, setPromotionCode,
    adjustPrice, setAdjustPrice,
    remark, setRemark,
    priceResult, setPriceResult,
    calcLoading, submitting,
    selectedDepositTotal, hasItems, rawTotal,
    addItem, removeItem,
    addGoodsItem, removeGoodsItem, updateGoodsQuantity,
    toggleDeposit, calcPrice, handleSubmit,
  } = useCreateOrder();

  // 未选择校区时提示
  if (!campusId) {
    return (
      <div className="flex items-center justify-center h-64 text-muted-foreground">
        请先在左侧选择校区
      </div>
    );
  }

  return (
    <div className="space-y-4 max-w-4xl">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="icon" onClick={() => router.back()}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div>
          <h1 className="text-2xl font-semibold">新建订单</h1>
          <p className="text-sm text-muted-foreground">选择学生和课程，创建订单</p>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        {/* 左侧：表单 */}
        <div className="md:col-span-2 space-y-4">
          {/* 基础信息 */}
          <Card>
            <CardHeader><CardTitle className="text-base">基础信息</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <label className="text-sm font-medium">学生 *</label>
                <StudentCombobox
                  value={studentId}
                  onChange={setStudentId}
                  campusId={campusId}
                />
              </div>
            </CardContent>
          </Card>

          <CourseItemsCard
            courses={courses}
            items={items}
            priceTier={priceTier}
            onAddItem={addItem}
            onRemoveItem={removeItem}
          />

          <GoodsItemsCard
            goodsList={goodsList}
            goodsItems={goodsItems}
            priceTier={priceTier}
            onAddGoodsItem={addGoodsItem}
            onRemoveGoodsItem={removeGoodsItem}
            onUpdateGoodsQuantity={updateGoodsQuantity}
          />

          <DepositCard
            availableDeposits={availableDeposits}
            selectedDepositIds={selectedDepositIds}
            selectedDepositTotal={selectedDepositTotal}
            onToggleDeposit={toggleDeposit}
          />

          {/* 优惠与备注 */}
          <Card>
            <CardHeader><CardTitle className="text-base">优惠与备注</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-sm font-medium">优惠码</label>
                  <Input value={promotionCode} onChange={(e) => { setPromotionCode(e.target.value); setPriceResult(null); }}
                    placeholder="输入优惠码" />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium">调价（元，负数为减价）</label>
                  <Input type="number" value={adjustPrice} onChange={(e) => { setAdjustPrice(e.target.value); setPriceResult(null); }}
                    placeholder="0.00" />
                </div>
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium">备注</label>
                <Input value={remark} onChange={(e) => setRemark(e.target.value)} placeholder="订单备注" />
              </div>
            </CardContent>
          </Card>
        </div>

        {/* 右侧：价格摘要 */}
        <div className="space-y-4">
          <PriceSummaryCard
            rawTotal={rawTotal}
            priceResult={priceResult}
            hasItems={hasItems}
            calcLoading={calcLoading}
            submitting={submitting}
            onCalcPrice={calcPrice}
            onSubmit={handleSubmit}
          />
        </div>
      </div>
    </div>
  );
}
