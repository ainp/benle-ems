"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ArrowLeft } from "lucide-react";
import { StudentCombobox } from "@/components/student-combobox";
import { CourseItemsCard } from "./course-items-card";
import { GoodsItemsCard } from "./goods-items-card";
import { DepositCard } from "./deposit-card";
import { DiscountPolicyCard } from "./discount-policy-card";
import { PriceSummaryCard } from "./price-summary-card";
import { BusinessTypeCard } from "./business-type-card";
import { useCreateOrder } from "./use-create-order";

export default function CreateOrderPage() {
  const {
    router, campusId,
    courses, goodsList, priceTier,
    studentId, setStudentId,
    items, goodsItems,
    availableDeposits, selectedDepositIds, transferId,
    discountPolicies, selectedPolicyIds, hasAnnualItem, autoRenewalPolicyIds, customPolicyAmounts,
    remark, setRemark,
    priceResult,
    calcLoading, submitting,
    selectedDepositTotal, hasItems, rawTotal,
    addItem, removeItem, updateItemQuantity, updatePeriod, updateItemStartPoint,
    addGoodsItem, removeGoodsItem, updateGoodsQuantity,
    toggleDeposit, togglePolicy, updateCustomAmount, calcPrice, handleSubmit,
    renewEligibility, effectiveBusinessType,
    businessTypeOverride, businessTypeOverrideReason, overrideBusinessType,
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

      {transferId && (
        <div className="rounded-md border border-orange-200 bg-orange-50 px-4 py-3 text-sm text-orange-800">
          🔁 此订单为「升档转期补差订单」（transferId: {transferId.slice(0, 12)}...），请选择「暑寒转春秋」类型的课程规格补差，提交后系统会自动激活转期。
        </div>
      )}

      <BusinessTypeCard
        renewEligibility={renewEligibility}
        effectiveBusinessType={effectiveBusinessType}
        override={businessTypeOverride}
        overrideReason={businessTypeOverrideReason}
        onOverride={overrideBusinessType}
      />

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
            campusId={campusId}
            onAddItem={addItem}
            onRemoveItem={removeItem}
            onUpdateQuantity={updateItemQuantity}
            onUpdatePeriod={updatePeriod}
            onUpdateStartPoint={updateItemStartPoint}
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

          <DiscountPolicyCard
            policies={discountPolicies}
            selectedIds={selectedPolicyIds}
            onToggle={togglePolicy}
            hasAnnualItem={hasAnnualItem}
            autoRenewalPolicyIds={autoRenewalPolicyIds}
            customAmounts={customPolicyAmounts}
            onCustomAmountChange={updateCustomAmount}
          />

          {/* 备注 */}
          <Card>
            <CardHeader><CardTitle className="text-base">备注</CardTitle></CardHeader>
            <CardContent>
              <Input value={remark} onChange={(e) => setRemark(e.target.value)} placeholder="订单备注（可选）" />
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
            hasDiscountPolicies={selectedPolicyIds.length > 0 && discountPolicies.some((p) => selectedPolicyIds.includes(p.id) && p.needApproval)}
            onCalcPrice={calcPrice}
            onSubmit={handleSubmit}
          />
        </div>
      </div>
    </div>
  );
}
