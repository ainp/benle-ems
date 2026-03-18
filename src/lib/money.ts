/**
 * 金额工具函数
 * 系统约定：所有金额存储为整数，单位为分（1元 = 100分）
 */

/** 分转元（显示用） */
export function fenToYuan(fen: number): string {
  return (fen / 100).toFixed(2);
}

/** 元转分（存储用） */
export function yuanToFen(yuan: number): number {
  return Math.round(yuan * 100);
}

/** 格式化金额（分 → 带¥的元） */
export function formatMoney(fen: number): string {
  return `¥${fenToYuan(fen)}`;
}

/** 解析旧系统金额到新系统分单位 */
export function legacyToFen(value: number, unit: "fen" | "yuan" | "yuan_int"): number {
  switch (unit) {
    case "fen":
      return value;
    case "yuan":
      return yuanToFen(value);
    case "yuan_int":
      return value * 100;
  }
}
