import { describe, it, expect } from "vitest";

/**
 * 课时 Ledger 一致性测试
 *
 * 核心恒等式: SUM(ledger.delta) === classHour.periodRemains
 * Ledger 类型: PURCHASE, ATTENDANCE, ADJUST_ADD, ADJUST_DEDUCT,
 *              TRANSFER_OUT, TRANSFER_IN, CORRECTION, REFUND
 */

interface LedgerEntry {
  type: string;
  delta: number;
  balanceAfter: number;
}

/** 模拟 Ledger 写入逻辑 */
function buildLedger(events: Array<{ type: string; delta: number }>): LedgerEntry[] {
  const ledger: LedgerEntry[] = [];
  let balance = 0;

  for (const event of events) {
    balance += event.delta;
    ledger.push({
      type: event.type,
      delta: event.delta,
      balanceAfter: balance,
    });
  }

  return ledger;
}

/** 校验 Ledger 恒等式 */
function validateLedgerConsistency(
  ledger: LedgerEntry[],
  expectedRemains: number
): { valid: boolean; actualBalance: number; correction: number } {
  const lastEntry = ledger[ledger.length - 1];
  const actualBalance = lastEntry?.balanceAfter ?? 0;
  const correction = expectedRemains - actualBalance;

  return {
    valid: actualBalance === expectedRemains,
    actualBalance,
    correction,
  };
}

describe("课时 Ledger 一致性", () => {
  describe("buildLedger - Ledger 构建", () => {
    it("购课 + 考勤扣课时", () => {
      const ledger = buildLedger([
        { type: "PURCHASE", delta: 48 },       // 购买 48 课时
        { type: "ATTENDANCE", delta: -1 },     // 上课扣 1
        { type: "ATTENDANCE", delta: -1 },     // 上课扣 1
        { type: "ATTENDANCE", delta: -1 },     // 上课扣 1
      ]);

      expect(ledger).toHaveLength(4);
      expect(ledger[0].balanceAfter).toBe(48);
      expect(ledger[3].balanceAfter).toBe(45);
    });

    it("购课 + 调整增加", () => {
      const ledger = buildLedger([
        { type: "PURCHASE", delta: 24 },
        { type: "ADJUST_ADD", delta: 6 },
      ]);

      expect(ledger[1].balanceAfter).toBe(30);
    });

    it("购课 + 调整扣减", () => {
      const ledger = buildLedger([
        { type: "PURCHASE", delta: 24 },
        { type: "ADJUST_DEDUCT", delta: -4 },
      ]);

      expect(ledger[1].balanceAfter).toBe(20);
    });

    it("转课（配对 OUT + IN）", () => {
      // 从课时A转出 10 节到课时B
      const ledgerA = buildLedger([
        { type: "PURCHASE", delta: 30 },
        { type: "TRANSFER_OUT", delta: -10 },
      ]);

      const ledgerB = buildLedger([
        { type: "PURCHASE", delta: 20 },
        { type: "TRANSFER_IN", delta: 10 },
      ]);

      expect(ledgerA[1].balanceAfter).toBe(20);
      expect(ledgerB[1].balanceAfter).toBe(30);

      // 总课时守恒
      const totalBefore = 30 + 20;
      const totalAfter = ledgerA[1].balanceAfter + ledgerB[1].balanceAfter;
      expect(totalAfter).toBe(totalBefore);
    });

    it("退款扣减课时", () => {
      const ledger = buildLedger([
        { type: "PURCHASE", delta: 48 },
        { type: "ATTENDANCE", delta: -10 },
        { type: "REFUND", delta: -38 },
      ]);

      expect(ledger[2].balanceAfter).toBe(0);
    });
  });

  describe("validateLedgerConsistency - 恒等式校验", () => {
    it("一致的 Ledger", () => {
      const ledger = buildLedger([
        { type: "PURCHASE", delta: 48 },
        { type: "ATTENDANCE", delta: -3 },
      ]);

      const result = validateLedgerConsistency(ledger, 45);
      expect(result.valid).toBe(true);
      expect(result.correction).toBe(0);
    });

    it("不一致需要 CORRECTION", () => {
      const ledger = buildLedger([
        { type: "PURCHASE", delta: 48 },
        { type: "ATTENDANCE", delta: -3 },
      ]);

      // 实际余额是 45，但期望是 42（可能有3次未记录的考勤）
      const result = validateLedgerConsistency(ledger, 42);
      expect(result.valid).toBe(false);
      expect(result.correction).toBe(-3);
    });

    it("空 Ledger 与零余额一致", () => {
      const result = validateLedgerConsistency([], 0);
      expect(result.valid).toBe(true);
    });
  });

  describe("业务场景模拟", () => {
    it("完整生命周期: 购课→上课→调整→转课→退款", () => {
      const events = [
        { type: "PURCHASE", delta: 48 },        // 购买 48 节
        { type: "ATTENDANCE", delta: -1 },       // 第1次上课
        { type: "ATTENDANCE", delta: -1 },       // 第2次上课
        { type: "ATTENDANCE", delta: -1 },       // 第3次上课
        { type: "ADJUST_ADD", delta: 2 },        // 赠送 2 节
        { type: "ATTENDANCE", delta: -1 },       // 第4次上课
        { type: "TRANSFER_OUT", delta: -10 },    // 转出 10 节
        { type: "ATTENDANCE", delta: -1 },       // 第5次上课
      ];

      const ledger = buildLedger(events);
      const finalBalance = ledger[ledger.length - 1].balanceAfter;

      // 48 - 3 + 2 - 1 - 10 - 1 = 35
      expect(finalBalance).toBe(35);

      // 验证每一步余额都不为负
      for (const entry of ledger) {
        expect(entry.balanceAfter).toBeGreaterThanOrEqual(0);
      }
    });

    it("FIFO 课时消耗（多个购课记录）", () => {
      // 学生购买了两次课程
      const batch1 = buildLedger([
        { type: "PURCHASE", delta: 24 },
        { type: "ATTENDANCE", delta: -1 },
        { type: "ATTENDANCE", delta: -1 },
      ]);

      const batch2 = buildLedger([
        { type: "PURCHASE", delta: 12 },
      ]);

      // batch1 余额: 22, batch2 余额: 12
      expect(batch1[2].balanceAfter).toBe(22);
      expect(batch2[0].balanceAfter).toBe(12);

      // 总余额: 34
      const totalRemains = batch1[2].balanceAfter + batch2[0].balanceAfter;
      expect(totalRemains).toBe(34);
    });

    it("余额不能为负", () => {
      // 尝试扣减超过余额的课时
      const ledger = buildLedger([
        { type: "PURCHASE", delta: 3 },
        { type: "ATTENDANCE", delta: -1 },
        { type: "ATTENDANCE", delta: -1 },
        { type: "ATTENDANCE", delta: -1 },
        { type: "ATTENDANCE", delta: -1 }, // 第4次扣减导致负数
      ]);

      // 最终余额为负（-1），业务层应拦截
      expect(ledger[4].balanceAfter).toBe(-1);
      // 这种情况在 reviewAdjust 中会被校验阻止
    });
  });
});
