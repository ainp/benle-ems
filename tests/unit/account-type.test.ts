import { describe, it, expect } from "vitest";
import {
  seasonToAccountType,
  toAccountType,
  parseDualAccountWhitelist,
  ACCOUNT_TYPE,
} from "@/lib/account-type";

describe("seasonToAccountType（season → 账户类型映射，全局统一无例外）", () => {
  it("春/秋/rolling(null/undefined) → 正规课", () => {
    expect(seasonToAccountType("spring")).toBe(ACCOUNT_TYPE.REGULAR);
    expect(seasonToAccountType("autumn")).toBe(ACCOUNT_TYPE.REGULAR);
    expect(seasonToAccountType(null)).toBe(ACCOUNT_TYPE.REGULAR);
    expect(seasonToAccountType(undefined)).toBe(ACCOUNT_TYPE.REGULAR);
  });
  it("暑/寒 → 假期课", () => {
    expect(seasonToAccountType("summer")).toBe(ACCOUNT_TYPE.HOLIDAY);
    expect(seasonToAccountType("winter")).toBe(ACCOUNT_TYPE.HOLIDAY);
  });
  it("未知季节保守兜底 → 正规课", () => {
    expect(seasonToAccountType("unknown")).toBe(ACCOUNT_TYPE.REGULAR);
  });
});

describe("toAccountType（运行期字符串守卫）", () => {
  it("仅接受 regular/holiday，其余返回 null", () => {
    expect(toAccountType("regular")).toBe(ACCOUNT_TYPE.REGULAR);
    expect(toAccountType("holiday")).toBe(ACCOUNT_TYPE.HOLIDAY);
    expect(toAccountType(null)).toBeNull();
    expect(toAccountType(undefined)).toBeNull();
    expect(toAccountType("xxx")).toBeNull();
  });
});

describe("parseDualAccountWhitelist（白名单 fail-closed 解析，回应 Codex medium）", () => {
  it("合法非空字符串数组通过", () => {
    expect(parseDualAccountWhitelist('["a","b"]')).toEqual(["a", "b"]);
  });
  it("非法 JSON 抛错", () => {
    expect(() => parseDualAccountWhitelist("not json")).toThrow();
  });
  it("非数组(对象)抛错", () => {
    expect(() => parseDualAccountWhitelist('{"a":1}')).toThrow();
  });
  it("空数组抛错", () => {
    expect(() => parseDualAccountWhitelist("[]")).toThrow();
  });
  it("含非字符串元素抛错", () => {
    expect(() => parseDualAccountWhitelist('["a",1]')).toThrow();
  });
  it("含空字符串元素抛错", () => {
    expect(() => parseDualAccountWhitelist('["a",""]')).toThrow();
  });
});
