import type { KpiPayload } from "@/services/home-summary.service";

/** loading 期 KPI 占位（label/value 均为 "—"），保持 grid 骨架不塌陷。 */
export function placeholderKpis(count: number): KpiPayload[] {
  return Array.from({ length: count }, () => ({ label: "—", value: "—" }));
}
