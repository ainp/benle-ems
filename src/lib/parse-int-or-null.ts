/** URL searchParam → number | null
 *  "null" / "" / 非数字 全返 null（用于支持「未识别桶」=null 的接口参数）
 */
export function parseIntOrNull(raw: string | null): number | null {
  if (raw === null || raw === "" || raw === "null") return null;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) ? n : null;
}
