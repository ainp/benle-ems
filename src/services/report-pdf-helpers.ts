/** PDF 报表共享 helper：金额/HTML 转义/日期格式。 */

export const yuan = (cents: number) =>
  `¥${(cents / 100).toLocaleString("zh-CN", { maximumFractionDigits: 0 })}`;

export const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export function ymd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function ym(d: Date): string {
  return ymd(d).slice(0, 7);
}
