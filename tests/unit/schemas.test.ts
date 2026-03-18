import { describe, it, expect } from "vitest";
import { paginationSchema, moneySchema, mobileSchema } from "@/schemas/common";
import { createOrderSchema, priceCalcSchema } from "@/schemas/order";
import { createScheduleSchema } from "@/schemas/class";
import { batchCreateCodeSchema } from "@/schemas/promotion";

describe("Zod Schema 验证", () => {
  describe("paginationSchema", () => {
    it("默认值", () => {
      const result = paginationSchema.parse({});
      expect(result).toEqual({ page: 1, pageSize: 20 });
    });

    it("字符串自动转换", () => {
      const result = paginationSchema.parse({ page: "3", pageSize: "10" });
      expect(result).toEqual({ page: 3, pageSize: 10 });
    });

    it("page 最小 1", () => {
      expect(() => paginationSchema.parse({ page: 0 })).toThrow();
    });

    it("pageSize 最大 100", () => {
      expect(() => paginationSchema.parse({ pageSize: 200 })).toThrow();
    });
  });

  describe("moneySchema - 金额校验", () => {
    it("接受非负整数", () => {
      expect(moneySchema.parse(0)).toBe(0);
      expect(moneySchema.parse(12345)).toBe(12345);
    });

    it("拒绝负数", () => {
      expect(() => moneySchema.parse(-1)).toThrow();
    });

    it("拒绝小数", () => {
      expect(() => moneySchema.parse(1.5)).toThrow();
    });
  });

  describe("mobileSchema - 手机号校验", () => {
    it("有效手机号", () => {
      expect(mobileSchema.parse("13812345678")).toBe("13812345678");
      expect(mobileSchema.parse("19988887777")).toBe("19988887777");
    });

    it("允许空字符串和 undefined", () => {
      expect(mobileSchema.parse("")).toBe("");
      expect(mobileSchema.parse(undefined)).toBeUndefined();
    });

    it("无效手机号", () => {
      expect(() => mobileSchema.parse("12345678901")).toThrow(); // 不以1[3-9]开头
      expect(() => mobileSchema.parse("1381234567")).toThrow();  // 少一位
      expect(() => mobileSchema.parse("138123456789")).toThrow(); // 多一位
    });
  });

  describe("createOrderSchema - 订单创建", () => {
    const validOrder = {
      studentId: "stu_1",
      campusId: "campus_1",
      items: [{ skuId: "sku_1", quantity: 1 }],
    };

    it("有效订单", () => {
      const result = createOrderSchema.parse(validOrder);
      expect(result.studentId).toBe("stu_1");
      expect(result.items).toHaveLength(1);
    });

    it("缺少学生ID", () => {
      expect(() => createOrderSchema.parse({ ...validOrder, studentId: "" })).toThrow();
    });

    it("空订单项", () => {
      expect(() => createOrderSchema.parse({ ...validOrder, items: [] })).toThrow();
    });

    it("数量必须为正整数", () => {
      expect(() =>
        createOrderSchema.parse({ ...validOrder, items: [{ skuId: "s", quantity: 0 }] })
      ).toThrow();
    });
  });

  describe("priceCalcSchema - 价格计算", () => {
    it("最小有效输入（含必填字段）", () => {
      const result = priceCalcSchema.parse({
        studentId: "stu_1",
        campusId: "campus_1",
        items: [{ skuId: "sku_1", quantity: 1 }],
      });
      expect(result.items).toHaveLength(1);
      expect(result.studentId).toBe("stu_1");
    });

    it("含可选优惠参数", () => {
      const result = priceCalcSchema.parse({
        studentId: "stu_1",
        campusId: "campus_1",
        items: [{ skuId: "sku_1", quantity: 2 }],
        promotionCode: "ABC123",
        adjustPrice: -500,
      });
      expect(result.promotionCode).toBe("ABC123");
      expect(result.adjustPrice).toBe(-500);
    });

    it("缺少 studentId 拒绝", () => {
      expect(() => priceCalcSchema.parse({
        campusId: "campus_1",
        items: [{ skuId: "sku_1", quantity: 1 }],
      })).toThrow();
    });
  });

  describe("createScheduleSchema - 排课创建", () => {
    const validSchedule = {
      classId: "cls_1",
      campusId: "campus_1",
      scheduleDate: "2026-03-15",
      startTime: "09:00",
      endTime: "10:30",
    };

    it("有效排课", () => {
      const result = createScheduleSchema.parse(validSchedule);
      expect(result.classId).toBe("cls_1");
      expect(result.deduct).toBe(1); // 默认扣1课时
    });

    it("时间格式校验", () => {
      expect(() =>
        createScheduleSchema.parse({ ...validSchedule, startTime: "9:00" })
      ).toThrow(); // 必须 HH:mm
    });

    it("日期不能为空", () => {
      expect(() =>
        createScheduleSchema.parse({ ...validSchedule, scheduleDate: "" })
      ).toThrow();
    });
  });

  describe("batchCreateCodeSchema - 批量生成优惠码", () => {
    it("有效输入", () => {
      const result = batchCreateCodeSchema.parse({
        count: 10,
        deductAmount: 10000,
      });
      expect(result.count).toBe(10);
      expect(result.concessionType).toBe(1); // 默认满减
    });

    it("count 最大 1000", () => {
      expect(() => batchCreateCodeSchema.parse({ count: 1001 })).toThrow();
    });

    it("count 最小 1", () => {
      expect(() => batchCreateCodeSchema.parse({ count: 0 })).toThrow();
    });
  });
});
