/**
 * 报表层货币展示统一入口。
 *
 * 历史：reports/ 下 11 处 page 各自写 `const yuan = (cents) => ...`，
 * 精度（0 或 2 位）在不同报表间分歧；本 helper 收敛口径。
 *
 * 服务端导出口径 → src/lib/export-xlsx.ts 中的 cents() helper（元/2 位）。
 */

export interface FormatYuanOptions {
  /** 小数位，默认 2 */
  digits?: number;
  /** 是否带 ¥ 前缀，默认 true */
  withSymbol?: boolean;
}

export function formatYuan(cents: number, options: FormatYuanOptions = {}): string {
  const { digits = 2, withSymbol = true } = options;
  const num = (cents / 100).toLocaleString("zh-CN", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return withSymbol ? `¥${num}` : num;
}
