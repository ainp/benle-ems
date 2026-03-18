import { describe, it, expect } from "vitest";

/**
 * 价格计算引擎纯逻辑测试
 *
 * 计算顺序: 组合优惠 → 优惠券 → 优惠码 → 调价 → 定金抵扣
 * 所有金额单位: 分
 */

/** 模拟价格计算引擎 */
function calculatePrice(opts: {
  items: Array<{ price: number; quantity: number; name?: string }>;
  combinationDiscount?: number;  // 组合优惠减免（分）
  couponDiscount?: number;       // 优惠券减免（分）
  codeDiscount?: number;         // 优惠码减免（分）
  adjustPrice?: number;          // 调价（负数=减价，分）
  depositDeduct?: number;        // 定金抵扣（分）
}): {
  totalPrice: number;
  discountPrice: number;
  adjustPrice: number;
  depositPrice: number;
  payPrice: number;
  discountLogs: { type: string; amount: number }[];
} {
  const {
    items, combinationDiscount = 0, couponDiscount = 0,
    codeDiscount = 0, adjustPrice = 0, depositDeduct = 0,
  } = opts;

  // 1. 计算原始总价
  const totalPrice = items.reduce((sum, i) => sum + i.price * i.quantity, 0);

  // 2. 累计优惠
  let currentPrice = totalPrice;
  const discountLogs: { type: string; amount: number }[] = [];

  // 组合优惠
  if (combinationDiscount > 0) {
    const d = Math.min(combinationDiscount, currentPrice);
    currentPrice -= d;
    discountLogs.push({ type: "COMBINATION", amount: d });
  }

  // 优惠券
  if (couponDiscount > 0) {
    const d = Math.min(couponDiscount, currentPrice);
    currentPrice -= d;
    discountLogs.push({ type: "COUPON", amount: d });
  }

  // 优惠码
  if (codeDiscount > 0) {
    const d = Math.min(codeDiscount, currentPrice);
    currentPrice -= d;
    discountLogs.push({ type: "CODE", amount: d });
  }

  const discountPrice = totalPrice - currentPrice;

  // 3. 调价（可为负数=减价）
  currentPrice += adjustPrice;
  if (currentPrice < 0) currentPrice = 0;

  // 4. 定金抵扣
  const actualDeposit = Math.min(depositDeduct, currentPrice);
  currentPrice -= actualDeposit;

  // 5. 最终价格 ≥ 0
  const payPrice = Math.max(0, currentPrice);

  return {
    totalPrice,
    discountPrice,
    adjustPrice,
    depositPrice: actualDeposit,
    payPrice,
    discountLogs,
  };
}

describe("价格计算引擎", () => {
  describe("基础计算", () => {
    it("无优惠直接计算", () => {
      const result = calculatePrice({
        items: [{ price: 10000, quantity: 2 }],
      });
      expect(result.totalPrice).toBe(20000);
      expect(result.payPrice).toBe(20000);
      expect(result.discountPrice).toBe(0);
    });

    it("多商品相加", () => {
      const result = calculatePrice({
        items: [
          { price: 5000, quantity: 1 },
          { price: 3000, quantity: 3 },
        ],
      });
      expect(result.totalPrice).toBe(14000); // 5000 + 9000
      expect(result.payPrice).toBe(14000);
    });
  });

  describe("4层优惠串联计算", () => {
    it("组合优惠", () => {
      const result = calculatePrice({
        items: [{ price: 10000, quantity: 1 }],
        combinationDiscount: 2000,
      });
      expect(result.payPrice).toBe(8000);
      expect(result.discountLogs).toHaveLength(1);
      expect(result.discountLogs[0].type).toBe("COMBINATION");
    });

    it("优惠券", () => {
      const result = calculatePrice({
        items: [{ price: 10000, quantity: 1 }],
        couponDiscount: 1500,
      });
      expect(result.payPrice).toBe(8500);
    });

    it("优惠码", () => {
      const result = calculatePrice({
        items: [{ price: 10000, quantity: 1 }],
        codeDiscount: 3000,
      });
      expect(result.payPrice).toBe(7000);
    });

    it("组合+优惠券+优惠码叠加", () => {
      const result = calculatePrice({
        items: [{ price: 20000, quantity: 1 }],
        combinationDiscount: 3000,
        couponDiscount: 2000,
        codeDiscount: 1000,
      });
      // 20000 - 3000 - 2000 - 1000 = 14000
      expect(result.payPrice).toBe(14000);
      expect(result.discountPrice).toBe(6000);
      expect(result.discountLogs).toHaveLength(3);
    });

    it("调价（减价）", () => {
      const result = calculatePrice({
        items: [{ price: 10000, quantity: 1 }],
        adjustPrice: -2000,
      });
      expect(result.payPrice).toBe(8000);
    });

    it("定金抵扣", () => {
      const result = calculatePrice({
        items: [{ price: 10000, quantity: 1 }],
        depositDeduct: 3000,
      });
      expect(result.payPrice).toBe(7000);
      expect(result.depositPrice).toBe(3000);
    });

    it("全部优惠叠加", () => {
      const result = calculatePrice({
        items: [{ price: 30000, quantity: 1 }],
        combinationDiscount: 5000,
        couponDiscount: 3000,
        codeDiscount: 2000,
        adjustPrice: -1000,
        depositDeduct: 5000,
      });
      // 30000 - 5000 - 3000 - 2000 = 20000 (discountPrice=10000)
      // 20000 + (-1000) = 19000 (adjustPrice)
      // min(5000, 19000) = 5000 (depositDeduct)
      // 19000 - 5000 = 14000
      expect(result.totalPrice).toBe(30000);
      expect(result.discountPrice).toBe(10000);
      expect(result.adjustPrice).toBe(-1000);
      expect(result.depositPrice).toBe(5000);
      expect(result.payPrice).toBe(14000);
    });
  });

  describe("边界情况", () => {
    it("优惠超过总价 → payPrice=0", () => {
      const result = calculatePrice({
        items: [{ price: 5000, quantity: 1 }],
        combinationDiscount: 10000, // 优惠超过总价
      });
      expect(result.payPrice).toBe(0);
      expect(result.discountPrice).toBe(5000); // 实际只减了 5000
    });

    it("定金抵扣不超过应付", () => {
      const result = calculatePrice({
        items: [{ price: 2000, quantity: 1 }],
        combinationDiscount: 1500,
        depositDeduct: 3000,
      });
      // 2000 - 1500 = 500, min(3000, 500) = 500
      expect(result.depositPrice).toBe(500);
      expect(result.payPrice).toBe(0);
    });

    it("零元订单", () => {
      const result = calculatePrice({
        items: [{ price: 0, quantity: 1 }],
      });
      expect(result.totalPrice).toBe(0);
      expect(result.payPrice).toBe(0);
    });

    it("调价导致负数 → 保底为0", () => {
      const result = calculatePrice({
        items: [{ price: 5000, quantity: 1 }],
        adjustPrice: -10000,
      });
      expect(result.payPrice).toBe(0);
    });

    it("串联优惠后续层以剩余价格为基数", () => {
      const result = calculatePrice({
        items: [{ price: 10000, quantity: 1 }],
        combinationDiscount: 8000,
        couponDiscount: 5000, // 优惠券 5000，但只剩 2000
      });
      // 10000 - 8000 = 2000, 优惠券只减 2000
      expect(result.discountPrice).toBe(10000);
      expect(result.payPrice).toBe(0);
    });
  });
});
