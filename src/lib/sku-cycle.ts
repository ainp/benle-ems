// SKU 期模板循环工具：起点 + 推理（前后端共用）
//
// 业务背景：
//   - 多期 SKU（如 240课时 8 期 = 春暑秋寒×2 年）的"期"实际是"语义循环"
//   - 用户报名时只需指定循环起点（季节 + 学年），后续期机械推理
//   - 学费/教材按"实际季节"查映射（不按模板序号）

import { parseAllowedSeasons, SEASON_ORDER, type SeasonCode } from "./season";

/** 期模板的最小数据形态（前后端通用） */
export interface PeriodTemplateLike {
  seqNo: number;
  allowedSeasons: string; // 逗号分隔
  periodHours: number;
  tuition: number | null;
  tuitionB?: number | null;
  textbookGoodsId: string | null;
  textbookPrice: number | null;
  textbookPriceB?: number | null;
}

/** 提取 SKU 涉及的"年内季节序列"（按春→暑→秋→寒全局顺序）
 * 240课时 模板 [春/秋, 暑/寒, ...] → ["spring","summer","autumn","winter"]
 * 180课时 模板 [春/秋, 暑, ...]   → ["spring","summer","autumn"]
 * 60课时(春/秋) 模板 [春,秋]       → ["spring","autumn"]
 */
export function getOrderedSeasons(templates: PeriodTemplateLike[]): SeasonCode[] {
  const used = new Set<SeasonCode>();
  for (const tpl of templates) {
    for (const s of parseAllowedSeasons(tpl.allowedSeasons)) used.add(s);
  }
  return SEASON_ORDER.filter((s) => used.has(s));
}

/** 建立 季节 → 学费 映射
 * 扫一遍模板，对每个季节取该季节首次出现的 tuition
 * 同一季节如果在多个模板里出现，假定金额相同（业务约束）；按 priceTier 选 tuition / tuitionB
 */
export function buildSeasonToTuitionMap(
  templates: PeriodTemplateLike[],
  priceTier: number,
): Map<SeasonCode, number | null> {
  const map = new Map<SeasonCode, number | null>();
  for (const tpl of templates) {
    const tierTuition =
      priceTier === 2 ? (tpl.tuitionB ?? tpl.tuition) : tpl.tuition;
    for (const s of parseAllowedSeasons(tpl.allowedSeasons)) {
      if (!map.has(s)) map.set(s, tierTuition);
    }
  }
  return map;
}

/** 建立 季节 → 教材金额 映射 */
export function buildSeasonToTextbookPriceMap(
  templates: PeriodTemplateLike[],
  priceTier: number,
): Map<SeasonCode, number | null> {
  const map = new Map<SeasonCode, number | null>();
  for (const tpl of templates) {
    const tierPrice =
      priceTier === 2 ? (tpl.textbookPriceB ?? tpl.textbookPrice) : tpl.textbookPrice;
    for (const s of parseAllowedSeasons(tpl.allowedSeasons)) {
      if (!map.has(s)) map.set(s, tierPrice);
    }
  }
  return map;
}

/** 建立 季节 → 教材商品 ID 映射 */
export function buildSeasonToTextbookGoodsIdMap(
  templates: PeriodTemplateLike[],
): Map<SeasonCode, string | null> {
  const map = new Map<SeasonCode, string | null>();
  for (const tpl of templates) {
    for (const s of parseAllowedSeasons(tpl.allowedSeasons)) {
      if (!map.has(s)) map.set(s, tpl.textbookGoodsId);
    }
  }
  return map;
}

/** SKU 起点推理结果的单期 */
export interface InferredPeriod {
  seqNo: number;
  season: SeasonCode;
  seasonYear: number;
  periodHours: number;
  tuition: number | null;
  textbookGoodsId: string | null;
  textbookPrice: number | null;
}

/** 起点推理：基于起点季节 + 起点学年 + SKU 期模板 → 自动展开 N 期
 *
 * 算法：
 *   ordered = SKU 涉及季节按全局顺序 [春,(暑),(秋),(寒)]
 *   K = ordered.length（年内期数）
 *   N = templates.length（总期数）
 *   startIdx = ordered.indexOf(startSeason)
 *
 *   for i in 0..N-1:
 *     seasonIdx = (startIdx + i) % K
 *     yearOffset = floor((startIdx + i) / K)
 *     第 i+1 期 = {
 *       season: ordered[seasonIdx],
 *       seasonYear: startYear + yearOffset,
 *       periodHours: templates[i].periodHours,  // 课时数仍按模板序号取
 *       tuition: 季节→学费映射 的查询结果,         // 学费按实际季节
 *       textbookPrice/textbookGoodsId: 同样按季节,
 *     }
 *
 * 设计要点：periodHours 按模板序号取（如 240课时每期都是 30 节，不变）；
 *           学费/教材按"实际季节"取，因为不同季节费率不同。
 */
export function inferPeriodsFromStart(
  templates: PeriodTemplateLike[],
  startSeason: SeasonCode,
  startYear: number,
  priceTier: number,
): InferredPeriod[] {
  const ordered = getOrderedSeasons(templates);
  if (ordered.length === 0) return [];
  const K = ordered.length;
  const N = templates.length;
  const startIdx = ordered.indexOf(startSeason);
  if (startIdx < 0) {
    throw new Error(`起点季节 ${startSeason} 不在 SKU 涉及季节内（${ordered.join(",")}）`);
  }

  const seasonTuition = buildSeasonToTuitionMap(templates, priceTier);
  const seasonTextbookPrice = buildSeasonToTextbookPriceMap(templates, priceTier);
  const seasonTextbookGoodsId = buildSeasonToTextbookGoodsIdMap(templates);

  return Array.from({ length: N }, (_, i) => {
    const seasonIdx = (startIdx + i) % K;
    const yearOffset = Math.floor((startIdx + i) / K);
    const season = ordered[seasonIdx];
    const tpl = templates[i];
    return {
      seqNo: i + 1,
      season,
      seasonYear: startYear + yearOffset,
      periodHours: tpl.periodHours,
      tuition: seasonTuition.get(season) ?? null,
      textbookGoodsId: seasonTextbookGoodsId.get(season) ?? null,
      textbookPrice: seasonTextbookPrice.get(season) ?? null,
    };
  });
}

/** 单期 SKU（K=1）不需要起点选择 */
export function isMultiSeasonSku(templates: PeriodTemplateLike[]): boolean {
  return getOrderedSeasons(templates).length >= 2;
}
