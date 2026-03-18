import { describe, it, expect } from "vitest";

// 直接从源文件复制纯函数进行测试（因为迁移脚本有 mysql2 依赖）
// 这些函数的实现与 scripts/migrate-legacy/utils.ts 一致

/** 元(DECIMAL) → 分(INT) */
function yuanToFen(yuan: number | string | null): number {
  if (yuan === null || yuan === undefined) return 0;
  return Math.round(Number(yuan) * 100);
}

/** 元(INT) → 分(INT) */
function yuanIntToFen(yuanInt: number | null): number {
  if (yuanInt === null || yuanInt === undefined) return 0;
  return yuanInt * 100;
}

/** 分直接返回 */
function fenDirect(fen: number | null): number {
  return fen ?? 0;
}

/** 毫秒时间戳 → Date */
function msToDate(ms: number | bigint | null): Date | null {
  if (ms === null || ms === undefined) return null;
  return new Date(Number(ms));
}

/** [2026, 2, 10] → Date */
function localDateArrayToDate(arr: number[] | string | null): Date | null {
  if (!arr) return null;
  const parsed = typeof arr === "string" ? JSON.parse(arr) : arr;
  if (!Array.isArray(parsed) || parsed.length < 3) return null;
  return new Date(parsed[0], parsed[1] - 1, parsed[2]);
}

/** [15, 30] → "15:30" */
function localTimeArrayToString(arr: number[] | string | null): string {
  if (!arr) return "00:00";
  const parsed = typeof arr === "string" ? JSON.parse(arr) : arr;
  if (!Array.isArray(parsed) || parsed.length < 2) return "00:00";
  return `${String(parsed[0]).padStart(2, "0")}:${String(parsed[1]).padStart(2, "0")}`;
}

/** BIT(1) deleted → deletedAt */
function deletedToDeletedAt(deleted: number | null): Date | null {
  if (deleted === null) return null;
  const val = Number(deleted);
  return val === 1 ? new Date() : null;
}

/** 旧 adjustType → 新 adjustType */
function mapAdjustType(oldType: number): string {
  const mapping: Record<number, string> = {
    1: "ADD", 2: "DEDUCT", 3: "ADD", 4: "DEDUCT",
    5: "TRANSFER_OUT", 6: "TRANSFER_IN", 7: "ADD",
  };
  return mapping[oldType] || "ADD";
}

// ========== 测试 ==========

describe("迁移工具函数", () => {
  describe("金额转换", () => {
    it("yuanToFen - 元(DECIMAL) → 分", () => {
      expect(yuanToFen(1867.64)).toBe(186764);
      expect(yuanToFen(0)).toBe(0);
      expect(yuanToFen(null)).toBe(0);
      expect(yuanToFen("99.99")).toBe(9999);
    });

    it("yuanIntToFen - 元(INT) → 分", () => {
      expect(yuanIntToFen(2000)).toBe(200000);
      expect(yuanIntToFen(0)).toBe(0);
      expect(yuanIntToFen(null)).toBe(0);
    });

    it("fenDirect - 分直接返回", () => {
      expect(fenDirect(12345)).toBe(12345);
      expect(fenDirect(null)).toBe(0);
    });
  });

  describe("时间转换", () => {
    it("msToDate - Java毫秒时间戳", () => {
      const date = msToDate(1772099508000);
      expect(date).toBeInstanceOf(Date);
      expect(date!.getFullYear()).toBeGreaterThanOrEqual(2026);
    });

    it("msToDate - null返回null", () => {
      expect(msToDate(null)).toBeNull();
    });

    it("msToDate - BigInt支持", () => {
      const date = msToDate(BigInt(1772099508000));
      expect(date).toBeInstanceOf(Date);
    });

    it("localDateArrayToDate - [2026,2,10] → Date", () => {
      const date = localDateArrayToDate([2026, 2, 10]);
      expect(date).toBeInstanceOf(Date);
      expect(date!.getFullYear()).toBe(2026);
      expect(date!.getMonth()).toBe(1); // 月份从0开始
      expect(date!.getDate()).toBe(10);
    });

    it("localDateArrayToDate - JSON字符串", () => {
      const date = localDateArrayToDate("[2026, 3, 15]");
      expect(date).toBeInstanceOf(Date);
      expect(date!.getMonth()).toBe(2); // 3月=索引2
    });

    it("localDateArrayToDate - null/无效", () => {
      expect(localDateArrayToDate(null)).toBeNull();
      expect(localDateArrayToDate("[1,2]")).toBeNull(); // 不够3个元素
    });

    it("localTimeArrayToString - [15,30] → '15:30'", () => {
      expect(localTimeArrayToString([15, 30])).toBe("15:30");
      expect(localTimeArrayToString([9, 0])).toBe("09:00");
      expect(localTimeArrayToString([0, 5])).toBe("00:05");
    });

    it("localTimeArrayToString - JSON字符串", () => {
      expect(localTimeArrayToString("[14, 45]")).toBe("14:45");
    });

    it("localTimeArrayToString - null/无效", () => {
      expect(localTimeArrayToString(null)).toBe("00:00");
    });
  });

  describe("deletedToDeletedAt", () => {
    it("deleted=1 → 返回 Date", () => {
      const result = deletedToDeletedAt(1);
      expect(result).toBeInstanceOf(Date);
    });

    it("deleted=0 → 返回 null", () => {
      expect(deletedToDeletedAt(0)).toBeNull();
    });

    it("deleted=null → 返回 null", () => {
      expect(deletedToDeletedAt(null)).toBeNull();
    });
  });

  describe("mapAdjustType - 课时调整类型", () => {
    it("1(增加) → ADD", () => expect(mapAdjustType(1)).toBe("ADD"));
    it("2(扣减) → DEDUCT", () => expect(mapAdjustType(2)).toBe("DEDUCT"));
    it("3(赠送) → ADD", () => expect(mapAdjustType(3)).toBe("ADD"));
    it("4(退课) → DEDUCT", () => expect(mapAdjustType(4)).toBe("DEDUCT"));
    it("5(转出) → TRANSFER_OUT", () => expect(mapAdjustType(5)).toBe("TRANSFER_OUT"));
    it("6(转入) → TRANSFER_IN", () => expect(mapAdjustType(6)).toBe("TRANSFER_IN"));
    it("7(矫正) → ADD", () => expect(mapAdjustType(7)).toBe("ADD"));
    it("未知类型 → ADD", () => expect(mapAdjustType(99)).toBe("ADD"));
  });
});
