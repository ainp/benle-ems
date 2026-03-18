import { describe, it, expect } from "vitest";
import { fenToYuan, yuanToFen, formatMoney, legacyToFen } from "@/lib/money";

describe("money 金额工具函数", () => {
  describe("fenToYuan - 分转元", () => {
    it("正常转换", () => {
      expect(fenToYuan(100)).toBe("1.00");
      expect(fenToYuan(12345)).toBe("123.45");
      expect(fenToYuan(1)).toBe("0.01");
    });

    it("零值", () => {
      expect(fenToYuan(0)).toBe("0.00");
    });

    it("大金额", () => {
      expect(fenToYuan(99999999)).toBe("999999.99");
    });

    it("负数金额", () => {
      expect(fenToYuan(-500)).toBe("-5.00");
    });
  });

  describe("yuanToFen - 元转分", () => {
    it("正常转换", () => {
      expect(yuanToFen(1)).toBe(100);
      expect(yuanToFen(123.45)).toBe(12345);
      expect(yuanToFen(0.01)).toBe(1);
    });

    it("零值", () => {
      expect(yuanToFen(0)).toBe(0);
    });

    it("浮点精度处理（经典问题 0.1+0.2）", () => {
      // 19.9 元 → 应该精确为 1990 分，而非 1989 或 1991
      expect(yuanToFen(19.9)).toBe(1990);
      expect(yuanToFen(0.1 + 0.2)).toBe(30); // 0.30000000000000004 → 30
    });

    it("大金额", () => {
      expect(yuanToFen(9999.99)).toBe(999999);
    });
  });

  describe("formatMoney - 格式化显示", () => {
    it("正常格式化", () => {
      expect(formatMoney(100)).toBe("¥1.00");
      expect(formatMoney(12345)).toBe("¥123.45");
    });

    it("零值", () => {
      expect(formatMoney(0)).toBe("¥0.00");
    });
  });

  describe("legacyToFen - 旧系统金额转换", () => {
    it("已是分的直接返回", () => {
      expect(legacyToFen(12345, "fen")).toBe(12345);
    });

    it("元(DECIMAL)转分", () => {
      expect(legacyToFen(123.45, "yuan")).toBe(12345);
      // 旧系统 student_class_hour.tuition 场景: 1867.64 元
      expect(legacyToFen(1867.64, "yuan")).toBe(186764);
    });

    it("元(INT)转分", () => {
      // 旧系统 promotion_code.fullAmount: 2000 元(INT)
      expect(legacyToFen(2000, "yuan_int")).toBe(200000);
      expect(legacyToFen(0, "yuan_int")).toBe(0);
    });
  });
});
