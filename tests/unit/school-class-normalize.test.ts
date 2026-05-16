import { describe, it, expect } from "vitest";
import {
  cnDigitToNum,
  normalizeGrade,
  normalizeClassNo,
  normalizeSchoolClass,
  gradeLabel,
} from "@/lib/school-class-normalize";

describe("校英 SchoolIn 归一化解析器", () => {
  describe("cnDigitToNum 中文/阿拉伯数字混合解析", () => {
    it("阿拉伯数字直接解析", () => {
      expect(cnDigitToNum("3")).toBe(3);
      expect(cnDigitToNum("12")).toBe(12);
      expect(cnDigitToNum("0")).toBe(0);
    });
    it("单字中文", () => {
      expect(cnDigitToNum("一")).toBe(1);
      expect(cnDigitToNum("六")).toBe(6);
      expect(cnDigitToNum("九")).toBe(9);
      expect(cnDigitToNum("两")).toBe(2);
    });
    it("十/十X/X十Y", () => {
      expect(cnDigitToNum("十")).toBe(10);
      expect(cnDigitToNum("十二")).toBe(12);
      expect(cnDigitToNum("二十")).toBe(20);
      expect(cnDigitToNum("二十三")).toBe(23);
    });
    it("无效输入返 null", () => {
      expect(cnDigitToNum("")).toBeNull();
      expect(cnDigitToNum("abc")).toBeNull();
      expect(cnDigitToNum("百")).toBeNull();
    });
  });

  describe("normalizeGrade 年级解析", () => {
    it("小学：阿拉伯 + 中文年级", () => {
      expect(normalizeGrade("一年级")).toBe(1);
      expect(normalizeGrade("三年级")).toBe(3);
      expect(normalizeGrade("3年级")).toBe(3);
      expect(normalizeGrade("六年级")).toBe(6);
    });

    it("小学：跨字段（grade 空，schoolClass 含年级）", () => {
      expect(normalizeGrade(null, "三年级2班")).toBe(3);
      expect(normalizeGrade("", "六年级(1)班")).toBe(6);
    });

    it("初中：初一/二/三 + 七/八/九年级", () => {
      expect(normalizeGrade("初一")).toBe(7);
      expect(normalizeGrade("初二")).toBe(8);
      expect(normalizeGrade("初三")).toBe(9);
      expect(normalizeGrade("七年级")).toBe(7);
      expect(normalizeGrade("八年级")).toBe(8);
      expect(normalizeGrade("九年级")).toBe(9);
      expect(normalizeGrade("初1")).toBe(7);
    });

    it("幼儿园：小班/中班/大班/学前", () => {
      expect(normalizeGrade("小班")).toBe(-3);
      expect(normalizeGrade("中班")).toBe(-2);
      expect(normalizeGrade("大班")).toBe(-1);
      expect(normalizeGrade("学前班")).toBe(-1);
    });

    it("高中：显式 null（不能误归一化为 1/2/3）", () => {
      expect(normalizeGrade("高一")).toBeNull();
      expect(normalizeGrade("高二")).toBeNull();
      expect(normalizeGrade("高三")).toBeNull();
      expect(normalizeGrade("高中")).toBeNull();
      expect(normalizeGrade("十年级")).toBeNull();
      expect(normalizeGrade("11年级")).toBeNull();
      expect(normalizeGrade("12年级")).toBeNull();
      expect(normalizeGrade("大学")).toBeNull();
    });

    it("短年级形式：'三年2班' / '小学三'", () => {
      expect(normalizeGrade(null, "三年2班")).toBe(3);
      expect(normalizeGrade("小学三")).toBe(3);
    });

    it("X-Y 形式：'3-2' 默认前为年级", () => {
      expect(normalizeGrade(null, "3-2")).toBe(3);
      expect(normalizeGrade(null, "7-1")).toBe(7);
    });

    it("空值 / 无法识别 → null", () => {
      expect(normalizeGrade(null, null)).toBeNull();
      expect(normalizeGrade("", "")).toBeNull();
      expect(normalizeGrade("未知班级")).toBeNull();
      expect(normalizeGrade("abc")).toBeNull();
    });
  });

  describe("normalizeClassNo 班号解析", () => {
    it("X班 标准形式", () => {
      expect(normalizeClassNo("2班")).toBe(2);
      expect(normalizeClassNo("二班")).toBe(2);
      expect(normalizeClassNo("12班")).toBe(12);
      expect(normalizeClassNo("十二班")).toBe(12);
    });

    it("X班 带前缀（年级 + 班号联写）", () => {
      expect(normalizeClassNo("三年级2班")).toBe(2);
      expect(normalizeClassNo("三年级二班")).toBe(2);
      // 注："初一三班" 在 normalizeClassNo 单字段层有"13 班 / 班号3"的歧义，
      // 期望交给 normalizeSchoolClass 组合层先剥离 grade 文字后再解析（见下面组合测试）
    });

    it("(X) 全/半角括号", () => {
      expect(normalizeClassNo("三(2)")).toBe(2);
      expect(normalizeClassNo("三（2）")).toBe(2);
      expect(normalizeClassNo("三(2)班")).toBe(2);
      expect(normalizeClassNo("三（二）班")).toBe(2);
    });

    it("X-Y 形式", () => {
      expect(normalizeClassNo("3-2")).toBe(2);
      expect(normalizeClassNo("7-1")).toBe(1);
    });

    it("纯数字 / 纯中文（prod 存量常见写法）", () => {
      expect(normalizeClassNo("2")).toBe(2);
      expect(normalizeClassNo("12")).toBe(12);
      expect(normalizeClassNo(" 3 ")).toBe(3);
      expect(normalizeClassNo("二")).toBe(2);
      expect(normalizeClassNo("十二")).toBe(12);
    });

    it("空值 / 无法识别 → null", () => {
      expect(normalizeClassNo("")).toBeNull();
      expect(normalizeClassNo(null)).toBeNull();
      expect(normalizeClassNo("三年级")).toBeNull();
    });
  });

  describe("normalizeSchoolClass 组合解析", () => {
    it("标准两字段", () => {
      expect(normalizeSchoolClass({ grade: "三年级", schoolClass: "2班" }))
        .toEqual({ normalizedGrade: 3, normalizedClassNo: 2 });
    });
    it("schoolClass 含完整信息", () => {
      expect(normalizeSchoolClass({ grade: null, schoolClass: "三(2)班" }))
        .toEqual({ normalizedGrade: 3, normalizedClassNo: 2 });
    });
    it("初中 + 括号班号", () => {
      expect(normalizeSchoolClass({ grade: "初一", schoolClass: "(2)班" }))
        .toEqual({ normalizedGrade: 7, normalizedClassNo: 2 });
    });
    it("剥离 grade 文字后再算班号（避免 '初一三班' 歧义）", () => {
      expect(normalizeSchoolClass({ grade: "初一", schoolClass: "初一三班" }))
        .toEqual({ normalizedGrade: 7, normalizedClassNo: 3 });
      expect(normalizeSchoolClass({ grade: "三年级", schoolClass: "三年级2班" }))
        .toEqual({ normalizedGrade: 3, normalizedClassNo: 2 });
    });
    it("幼儿园 + 班号", () => {
      expect(normalizeSchoolClass({ grade: "中班", schoolClass: "1班" }))
        .toEqual({ normalizedGrade: -2, normalizedClassNo: 1 });
    });
    it("高中年级 → null 但班号仍能解析", () => {
      expect(normalizeSchoolClass({ grade: "高一", schoolClass: "(1)班" }))
        .toEqual({ normalizedGrade: null, normalizedClassNo: 1 });
    });
    it("完全无效", () => {
      expect(normalizeSchoolClass({ grade: null, schoolClass: null }))
        .toEqual({ normalizedGrade: null, normalizedClassNo: null });
    });
  });

  describe("gradeLabel 反向显示", () => {
    it("幼儿园三档", () => {
      expect(gradeLabel(-3)).toBe("幼儿园小班");
      expect(gradeLabel(-2)).toBe("幼儿园中班");
      expect(gradeLabel(-1)).toBe("幼儿园大班");
    });
    it("小学/初中", () => {
      expect(gradeLabel(1)).toBe("一年级");
      expect(gradeLabel(6)).toBe("六年级");
      expect(gradeLabel(7)).toBe("初一");
      expect(gradeLabel(9)).toBe("初三");
    });
    it("null → 未识别", () => {
      expect(gradeLabel(null)).toBe("未识别");
    });
  });
});
