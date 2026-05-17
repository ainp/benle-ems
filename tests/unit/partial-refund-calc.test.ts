/**
 * Phase 7 partial 退费纯算法单元测试
 *
 * 覆盖 calcPeriodRefund 纯函数：
 *  - 未消耗整期退（remains = periodHours）
 *  - 部分消耗按比例折算（remains = periodHours - consumedHours）
 *  - 教材已确认收入 → theoreticalTextbook = 0
 *  - 教材未确认 → theoreticalTextbook = 全额
 *  - 边界：periodHours = 0、consumedHours = periodHours、单价非整除
 *  - needsSplit 标识（consumedHours > 0）
 */
import { describe, it, expect } from "vitest";
import { calcPeriodRefund } from "@/services/finance-refund.service";

const base = {
  id: "p1", orderItemId: "oi1", seqNo: 1,
  season: "spring", seasonYear: 2026,
  classId: null,
};

describe("calcPeriodRefund：未消耗整期退（full）", () => {
  it("学费 ¥300，教材 ¥10，0 消耗 → 退全额 ¥310", () => {
    const r = calcPeriodRefund({
      ...base, periodHours: 30, consumedHours: 0,
      tuition: 30000, textbookPaid: 1000, textbookRevenueRecognized: false,
    });
    expect(r.theoreticalTuition).toBe(30000);
    expect(r.theoreticalTextbook).toBe(1000);
    expect(r.theoreticalSubtotal).toBe(31000);
    expect(r.remainsHours).toBe(30);
    expect(r.needsSplit).toBe(false);
  });

  it("教材未确认 + 0 消耗 → 教材全退", () => {
    const r = calcPeriodRefund({
      ...base, periodHours: 30, consumedHours: 0,
      tuition: 30000, textbookPaid: 500, textbookRevenueRecognized: false,
    });
    expect(r.theoreticalTextbook).toBe(500);
  });
});

describe("calcPeriodRefund：部分消耗按比例折算（partial）", () => {
  it("学费 ¥309.8，30 节消耗 4 节 → 学费按 26/30 折算 = floor(30980 × 26/30) = ¥268.49", () => {
    const r = calcPeriodRefund({
      ...base, periodHours: 30, consumedHours: 4,
      tuition: 30980, textbookPaid: 1000, textbookRevenueRecognized: true,
    });
    expect(r.theoreticalTuition).toBe(Math.floor(30980 * 26 / 30)); // 26849
    expect(r.theoreticalTextbook).toBe(0); // 教材已确认不退
    expect(r.theoreticalSubtotal).toBe(26849);
    expect(r.remainsHours).toBe(26);
    expect(r.needsSplit).toBe(true);
  });

  it("学费 ¥300，30 节消耗 15 节 → 退一半 ¥150", () => {
    const r = calcPeriodRefund({
      ...base, periodHours: 30, consumedHours: 15,
      tuition: 30000, textbookPaid: 0, textbookRevenueRecognized: true,
    });
    expect(r.theoreticalTuition).toBe(15000);
    expect(r.remainsHours).toBe(15);
  });

  it("教材未确认 + 部分消耗 → 教材仍全退（不按比例摊）", () => {
    const r = calcPeriodRefund({
      ...base, periodHours: 30, consumedHours: 5,
      tuition: 30000, textbookPaid: 500, textbookRevenueRecognized: false,
    });
    expect(r.theoreticalTextbook).toBe(500); // 全退不按比例
  });
});

describe("calcPeriodRefund：边界情况", () => {
  it("periodHours = 0 → theoreticalTuition = 0（防除零）", () => {
    const r = calcPeriodRefund({
      ...base, periodHours: 0, consumedHours: 0,
      tuition: 30000, textbookPaid: 0, textbookRevenueRecognized: false,
    });
    expect(r.theoreticalTuition).toBe(0);
    expect(r.remainsHours).toBe(0);
  });

  it("consumedHours === periodHours → remains 0，理论退款 0", () => {
    const r = calcPeriodRefund({
      ...base, periodHours: 30, consumedHours: 30,
      tuition: 30000, textbookPaid: 1000, textbookRevenueRecognized: true,
    });
    expect(r.remainsHours).toBe(0);
    expect(r.theoreticalTuition).toBe(0);
    expect(r.theoreticalTextbook).toBe(0);
    expect(r.needsSplit).toBe(true); // consumedHours > 0
  });

  it("非整除单价：¥309.7 / 30 = 10.32… → floor 折算", () => {
    const r = calcPeriodRefund({
      ...base, periodHours: 30, consumedHours: 4,
      tuition: 30970, textbookPaid: 0, textbookRevenueRecognized: true,
    });
    // floor(30970 × 26/30) = floor(26840.66) = 26840
    expect(r.theoreticalTuition).toBe(26840);
  });
});

describe("calcPeriodRefund：needsSplit 标识", () => {
  it.each([
    [0, false],
    [1, true],
    [15, true],
    [29, true],
    [30, true],
  ])("consumedHours=%i → needsSplit=%s", (consumed, expected) => {
    const r = calcPeriodRefund({
      ...base, periodHours: 30, consumedHours: consumed,
      tuition: 30000, textbookPaid: 0, textbookRevenueRecognized: false,
    });
    expect(r.needsSplit).toBe(expected);
  });
});

describe("calcPeriodRefund：classId / season 透传", () => {
  it("classId 透传", () => {
    const r = calcPeriodRefund({
      ...base, classId: "cls123",
      periodHours: 30, consumedHours: 5,
      tuition: 30000, textbookPaid: 0, textbookRevenueRecognized: false,
    });
    expect(r.classId).toBe("cls123");
  });

  it("rolling 形态 season=null seasonYear=null 也支持", () => {
    const r = calcPeriodRefund({
      ...base, season: null, seasonYear: null,
      periodHours: 160, consumedHours: 2,
      tuition: 1280000, textbookPaid: 80000, textbookRevenueRecognized: true,
    });
    expect(r.season).toBeNull();
    expect(r.seasonYear).toBeNull();
    expect(r.remainsHours).toBe(158);
    expect(r.theoreticalTuition).toBe(Math.floor(1280000 * 158 / 160)); // 1264000
    expect(r.theoreticalTextbook).toBe(0);
  });
});
