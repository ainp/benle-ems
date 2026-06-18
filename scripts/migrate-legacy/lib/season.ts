/**
 * season - 季节标签解析（迁移全链单一真相源）
 *
 * 旧库 `season_tag`（product_spu / classes_info 共用同一编码）→ {season, year}。
 *
 * ⚠️ 单一真相源的意义：
 *   - 05_orders 用它从 spu.season_tag 推 OrderItemPeriod.season/seasonYear
 *   - 08a_classes 用它从 classes_info.season_tag 推 Class.season/seasonYear
 *   - 08f 回填 OrderItemPeriod.classId 时用 (student+course+season+seasonYear) 匹配
 *   → 三处季节口径**必须逐字一致**，否则回填匹配不上。故抽此共享，杜绝副本漂移。
 *
 * 全年班特例：`YYYY_Y`（Y=Yearly 全年班，如 classes_info "2026_Y"）不含季节词
 *   → season=null + year=YYYY（rolling 语义）。新系统 Class.season/OrderItemPeriod.season
 *   对 rolling 本就是 null，口径自洽。
 */
// season → accountType（正规/假期）纯函数：迁移归账复用应用层单一实现，杜绝口径副本。
// account-type-constants.ts 是 client-safe 纯函数、零 prisma 依赖，可安全被迁移脚本 import
// （tsx 相对 import src 已有先例：03_students.ts → ../../src/lib/school-class-normalize）。
export { seasonToAccountType } from "../../../src/lib/account-type-constants";

export function parseSeasonTag(tag: string | null): { season: string | null; year: number | null } {
  if (!tag) return { season: null, year: null };
  const m = String(tag).match(/(\d{4})/);
  const year = m ? parseInt(m[1]) : null;
  const sm =
    String(tag).toLowerCase().match(/(spring|summer|autumn|fall|winter)/) ||
    (/[春]/.test(tag) ? ["", "spring"]
      : /[夏暑]/.test(tag) ? ["", "summer"]
      : /[秋]/.test(tag) ? ["", "autumn"]
      : /[冬寒]/.test(tag) ? ["", "winter"]
      : null);
  const season = sm ? (sm[1] === "fall" ? "autumn" : sm[1]) : null;
  return { season, year };
}
