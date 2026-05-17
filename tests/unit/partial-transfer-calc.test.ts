/**
 * Phase 7 partial 拆期转期金额公式单元测试
 *
 * 覆盖 calcPartialTransferAmounts 纯函数：
 *  - 同档 spring→autumn 相同 tuition → 必然走 upgrade（迁移金额 < 满期金额）
 *  - upgrade 跨档 summer→spring（暑便宜→春贵）
 *  - downgrade 跨档 spring→summer（春贵→暑便宜）
 *  - 不变式：keptTuition + transferredTuition === fromTuition（精度无丢失）
 *  - 边界：consumedHours=0 / consumedHours=periodHours / 非整除
 *  - 错误：periodHours=0 / consumedHours 越界
 */
import { describe, it, expect } from "vitest";
import { calcPartialTransferAmounts } from "@/lib/period-transfer-helpers";

describe("calcPartialTransferAmounts：partial 模式 same 必走 upgrade（拆期算法陷阱）", () => {
  it("春→秋 同档 tuition 相同 → upgrade（because transferredTuition < newPeriodTuition）", () => {
    const r = calcPartialTransferAmounts(
      { periodHours: 30, consumedHours: 4, tuition: 30980 },
      { periodHours: 30, tuition: 30980 },
    );
    expect(r.keptTuition).toBe(Math.floor(30980 * 4 / 30)); // 4130
    expect(r.transferredTuition).toBe(30980 - 4130); // 26850
    expect(r.newPeriodTuition).toBe(30980);
    expect(r.tuitionDeltaCents).toBe(30980 - 26850); // 4130
    expect(r.settlementKind).toBe("upgrade");
  });

  it("不变式：keptTuition + transferredTuition === fromTuition", () => {
    const cases: Array<[number, number, number]> = [
      [30, 4, 30980],   // 非整除
      [30, 15, 30000],  // 整除
      [40, 7, 28000],   // 另一种比例
      [30, 1, 30000],   // 最小消耗
      [30, 29, 30000],  // 几乎全消耗
    ];
    for (const [ph, ch, tu] of cases) {
      const r = calcPartialTransferAmounts(
        { periodHours: ph, consumedHours: ch, tuition: tu },
        { periodHours: ph, tuition: tu },
      );
      expect(r.keptTuition + r.transferredTuition).toBe(tu);
    }
  });
});

describe("calcPartialTransferAmounts：upgrade 跨档", () => {
  it("暑期 30 节 ¥160 已消耗 2 节 → 春期 30 节 ¥300（贵） 必然 upgrade", () => {
    const r = calcPartialTransferAmounts(
      { periodHours: 30, consumedHours: 2, tuition: 16000 },
      { periodHours: 30, tuition: 30000 },
    );
    expect(r.keptTuition).toBe(Math.floor(16000 * 2 / 30)); // 1066
    expect(r.transferredTuition).toBe(16000 - 1066); // 14934
    expect(r.newPeriodTuition).toBe(30000);
    expect(r.tuitionDeltaCents).toBe(30000 - 14934); // 15066
    expect(r.settlementKind).toBe("upgrade");
    expect(r.remainsHours).toBe(28);
  });
});

describe("calcPartialTransferAmounts：downgrade 跨档", () => {
  it("春期 30 节 ¥300 已消耗 4 节 → 暑期 30 节 ¥160（便宜） 必然 downgrade", () => {
    const r = calcPartialTransferAmounts(
      { periodHours: 30, consumedHours: 4, tuition: 30000 },
      { periodHours: 30, tuition: 16000 },
    );
    expect(r.keptTuition).toBe(Math.floor(30000 * 4 / 30)); // 4000
    expect(r.transferredTuition).toBe(30000 - 4000); // 26000
    expect(r.newPeriodTuition).toBe(16000);
    expect(r.tuitionDeltaCents).toBe(16000 - 26000); // -10000
    expect(r.settlementKind).toBe("downgrade");
  });
});

describe("calcPartialTransferAmounts：边界情况", () => {
  it("consumedHours=0 → keptTuition=0，transferredTuition=fromTuition", () => {
    const r = calcPartialTransferAmounts(
      { periodHours: 30, consumedHours: 0, tuition: 30000 },
      { periodHours: 30, tuition: 30000 },
    );
    expect(r.keptTuition).toBe(0);
    expect(r.transferredTuition).toBe(30000);
    expect(r.remainsHours).toBe(30);
    expect(r.tuitionDeltaCents).toBe(0);
    expect(r.settlementKind).toBe("same");
  });

  it("consumedHours=periodHours → transferredTuition 几乎为 0", () => {
    const r = calcPartialTransferAmounts(
      { periodHours: 30, consumedHours: 30, tuition: 30000 },
      { periodHours: 30, tuition: 30000 },
    );
    expect(r.keptTuition).toBe(30000);
    expect(r.transferredTuition).toBe(0);
    expect(r.remainsHours).toBe(0);
    expect(r.tuitionDeltaCents).toBe(30000); // 需补满期全额
    expect(r.settlementKind).toBe("upgrade");
  });

  it("新期 periodHours 与原期不同（如 40 节 SKU）", () => {
    const r = calcPartialTransferAmounts(
      { periodHours: 30, consumedHours: 4, tuition: 30000 },
      { periodHours: 40, tuition: 40000 },
    );
    expect(r.newPeriodHours).toBe(40);
    expect(r.newPeriodTuition).toBe(40000);
    expect(r.keptTuition).toBe(4000);
    expect(r.transferredTuition).toBe(26000);
    expect(r.tuitionDeltaCents).toBe(40000 - 26000); // 14000
  });
});

describe("calcPartialTransferAmounts：参数校验", () => {
  it("fromPeriod.periodHours = 0 抛错", () => {
    expect(() =>
      calcPartialTransferAmounts(
        { periodHours: 0, consumedHours: 0, tuition: 0 },
        { periodHours: 30, tuition: 30000 },
      ),
    ).toThrow("fromPeriod.periodHours 必须 > 0");
  });

  it("refPeriod.periodHours = 0 抛错", () => {
    expect(() =>
      calcPartialTransferAmounts(
        { periodHours: 30, consumedHours: 4, tuition: 30000 },
        { periodHours: 0, tuition: 0 },
      ),
    ).toThrow("refPeriod.periodHours 必须 > 0");
  });

  it("consumedHours > periodHours 抛错", () => {
    expect(() =>
      calcPartialTransferAmounts(
        { periodHours: 30, consumedHours: 31, tuition: 30000 },
        { periodHours: 30, tuition: 30000 },
      ),
    ).toThrow(/consumedHours 越界/);
  });

  it("consumedHours < 0 抛错", () => {
    expect(() =>
      calcPartialTransferAmounts(
        { periodHours: 30, consumedHours: -1, tuition: 30000 },
        { periodHours: 30, tuition: 30000 },
      ),
    ).toThrow(/consumedHours 越界/);
  });
});

describe("calcPartialTransferAmounts：settlementKind 判定", () => {
  it.each([
    [{ periodHours: 30, consumedHours: 4, tuition: 30000 }, { periodHours: 30, tuition: 30000 }, "upgrade"],
    [{ periodHours: 30, consumedHours: 4, tuition: 30000 }, { periodHours: 30, tuition: 16000 }, "downgrade"],
    [{ periodHours: 30, consumedHours: 0, tuition: 30000 }, { periodHours: 30, tuition: 30000 }, "same"],
  ])("from=%o ref=%o → %s", (from, ref, kind) => {
    const r = calcPartialTransferAmounts(from, ref);
    expect(r.settlementKind).toBe(kind);
  });
});
