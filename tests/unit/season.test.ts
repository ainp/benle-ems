import { describe, it, expect } from "vitest";
import {
  monthToSeason,
  deriveSeasonFromDate,
  pickDefaultSeason,
  parseAllowedSeasons,
  SEASON_ORDER,
  SEASON_LABELS,
  SEASON_TUITION_WEIGHT,
} from "@/lib/season";

describe("season.ts 季节工具", () => {
  describe("monthToSeason", () => {
    it("3-6 月 → 春", () => {
      [3, 4, 5, 6].forEach((m) => expect(monthToSeason(m)).toBe("spring"));
    });
    it("7-8 月 → 暑", () => {
      [7, 8].forEach((m) => expect(monthToSeason(m)).toBe("summer"));
    });
    it("9-11 月 → 秋", () => {
      [9, 10, 11].forEach((m) => expect(monthToSeason(m)).toBe("autumn"));
    });
    it("12、1、2 月 → 寒", () => {
      [12, 1, 2].forEach((m) => expect(monthToSeason(m)).toBe("winter"));
    });
  });

  describe("deriveSeasonFromDate — 学年归属", () => {
    it("2026-04（春）→ 2026 学年", () => {
      const r = deriveSeasonFromDate(new Date("2026-04-15"));
      expect(r).toEqual({ season: "spring", seasonYear: 2026 });
    });
    it("2026-08（暑）→ 2026 学年", () => {
      const r = deriveSeasonFromDate(new Date("2026-08-01"));
      expect(r).toEqual({ season: "summer", seasonYear: 2026 });
    });
    it("2026-10（秋）→ 2026 学年", () => {
      const r = deriveSeasonFromDate(new Date("2026-10-20"));
      expect(r).toEqual({ season: "autumn", seasonYear: 2026 });
    });
    it("2026-12（寒）→ 2026 学年", () => {
      const r = deriveSeasonFromDate(new Date("2026-12-25"));
      expect(r).toEqual({ season: "winter", seasonYear: 2026 });
    });
    it("2027-01（寒，跨年）→ 仍 2026 学年", () => {
      const r = deriveSeasonFromDate(new Date("2027-01-15"));
      expect(r).toEqual({ season: "winter", seasonYear: 2026 });
    });
    it("2027-02（寒，跨年）→ 仍 2026 学年", () => {
      const r = deriveSeasonFromDate(new Date("2027-02-28"));
      expect(r).toEqual({ season: "winter", seasonYear: 2026 });
    });
  });

  describe("pickDefaultSeason — 从 allowed 集合中挑最近季节", () => {
    it("当前在 allowed 中 → 直接用", () => {
      const r = pickDefaultSeason(["spring", "autumn"], { season: "spring", seasonYear: 2026 });
      expect(r).toEqual({ season: "spring", seasonYear: 2026 });
    });
    it("当前不在 allowed → 找下一个", () => {
      const r = pickDefaultSeason(["autumn"], { season: "spring", seasonYear: 2026 });
      expect(r).toEqual({ season: "autumn", seasonYear: 2026 });
    });
    it("从 winter 绕到下一年 spring → 学年 +1", () => {
      const r = pickDefaultSeason(["spring"], { season: "winter", seasonYear: 2026 });
      expect(r).toEqual({ season: "spring", seasonYear: 2027 });
    });
    it("空 allowed → 返回 current", () => {
      const r = pickDefaultSeason([], { season: "spring", seasonYear: 2026 });
      expect(r).toEqual({ season: "spring", seasonYear: 2026 });
    });
  });

  describe("parseAllowedSeasons", () => {
    it("逗号分隔正确解析", () => {
      expect(parseAllowedSeasons("spring,autumn")).toEqual(["spring", "autumn"]);
    });
    it("过滤无效值", () => {
      expect(parseAllowedSeasons("spring,unknown,winter")).toEqual(["spring", "winter"]);
    });
    it("空/null/undefined 返回空数组", () => {
      expect(parseAllowedSeasons("")).toEqual([]);
      expect(parseAllowedSeasons(null)).toEqual([]);
      expect(parseAllowedSeasons(undefined)).toEqual([]);
    });
  });

  describe("常量", () => {
    it("SEASON_TUITION_WEIGHT 春秋=2, 暑寒=1（2:1 拆分规则）", () => {
      expect(SEASON_TUITION_WEIGHT.spring).toBe(2);
      expect(SEASON_TUITION_WEIGHT.autumn).toBe(2);
      expect(SEASON_TUITION_WEIGHT.summer).toBe(1);
      expect(SEASON_TUITION_WEIGHT.winter).toBe(1);
    });
    it("SEASON_ORDER 顺序与 4 季商业逻辑一致", () => {
      expect(SEASON_ORDER).toEqual(["spring", "summer", "autumn", "winter"]);
    });
    it("SEASON_LABELS 中文映射齐全", () => {
      expect(SEASON_LABELS.spring).toBe("春");
      expect(SEASON_LABELS.summer).toBe("暑");
      expect(SEASON_LABELS.autumn).toBe("秋");
      expect(SEASON_LABELS.winter).toBe("寒");
    });
  });
});
