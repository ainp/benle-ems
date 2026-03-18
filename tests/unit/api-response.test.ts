import { describe, it, expect } from "vitest";
import { parsePagination, enforceCampusScope } from "@/lib/api-response";

describe("api-response 工具函数", () => {
  describe("parsePagination - 解析分页参数", () => {
    it("默认值", () => {
      const sp = new URLSearchParams();
      const result = parsePagination(sp);
      expect(result).toEqual({ page: 1, pageSize: 20, skip: 0 });
    });

    it("正常参数", () => {
      const sp = new URLSearchParams({ page: "3", pageSize: "10" });
      const result = parsePagination(sp);
      expect(result).toEqual({ page: 3, pageSize: 10, skip: 20 });
    });

    it("page 最小为 1", () => {
      const sp = new URLSearchParams({ page: "0" });
      expect(parsePagination(sp).page).toBe(1);

      const sp2 = new URLSearchParams({ page: "-5" });
      expect(parsePagination(sp2).page).toBe(1);
    });

    it("pageSize 最大为 100", () => {
      const sp = new URLSearchParams({ pageSize: "500" });
      expect(parsePagination(sp).pageSize).toBe(100);
    });

    it("pageSize 为 0 时使用默认值（Number(0) 为 falsy）", () => {
      const sp = new URLSearchParams({ pageSize: "0" });
      // Number("0") || 20 → 0 是 falsy，返回默认值 20
      expect(parsePagination(sp).pageSize).toBe(20);
    });

    it("skip 计算正确", () => {
      const sp = new URLSearchParams({ page: "5", pageSize: "15" });
      const result = parsePagination(sp);
      expect(result.skip).toBe(60); // (5-1)*15
    });

    it("非数字参数使用默认值", () => {
      const sp = new URLSearchParams({ page: "abc", pageSize: "xyz" });
      const result = parsePagination(sp);
      expect(result).toEqual({ page: 1, pageSize: 20, skip: 0 });
    });
  });

  describe("enforceCampusScope - 校区数据隔离", () => {
    it("有校区ID时返回过滤条件", () => {
      expect(enforceCampusScope("campus_123")).toEqual({ campusId: "campus_123" });
    });

    it("无校区ID时抛错", () => {
      expect(() => enforceCampusScope(null)).toThrow("必须选择校区");
    });
  });
});
