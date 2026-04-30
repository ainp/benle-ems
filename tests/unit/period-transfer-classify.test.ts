import { describe, it, expect } from "vitest";
import { classifyTransfer } from "@/services/period-transfer.service";

/**
 * 转期规则覆盖矩阵（4×4 = 16 种 from→to 组合，但 from===to 已在 service 层提前拦截，所以测试用例用 12 种）：
 *  - same:      春↔秋, 暑↔寒
 *  - downgrade: 春→暑, 春→寒, 秋→暑, 秋→寒
 *  - upgrade:   暑→春, 暑→秋, 寒→春, 寒→秋
 */
describe("classifyTransfer", () => {
  describe("same（同档互转，免费）", () => {
    it("春→秋", () => expect(classifyTransfer("spring", "autumn")).toBe("same"));
    it("秋→春", () => expect(classifyTransfer("autumn", "spring")).toBe("same"));
    it("暑→寒", () => expect(classifyTransfer("summer", "winter")).toBe("same"));
    it("寒→暑", () => expect(classifyTransfer("winter", "summer")).toBe("same"));
  });

  describe("downgrade（春秋→暑寒，免费）", () => {
    it("春→暑", () => expect(classifyTransfer("spring", "summer")).toBe("downgrade"));
    it("春→寒", () => expect(classifyTransfer("spring", "winter")).toBe("downgrade"));
    it("秋→暑", () => expect(classifyTransfer("autumn", "summer")).toBe("downgrade"));
    it("秋→寒", () => expect(classifyTransfer("autumn", "winter")).toBe("downgrade"));
  });

  describe("upgrade（暑寒→春秋，需付费）", () => {
    it("暑→春", () => expect(classifyTransfer("summer", "spring")).toBe("upgrade"));
    it("暑→秋", () => expect(classifyTransfer("summer", "autumn")).toBe("upgrade"));
    it("寒→春", () => expect(classifyTransfer("winter", "spring")).toBe("upgrade"));
    it("寒→秋", () => expect(classifyTransfer("winter", "autumn")).toBe("upgrade"));
  });
});
