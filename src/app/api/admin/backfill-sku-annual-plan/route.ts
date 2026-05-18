import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";

/**
 * POST /api/admin/backfill-sku-annual-plan
 *
 * 一次性数据迁移：把"招新优惠 SKU"显式标记 isAnnualPlan=true（字段名保留历史命名）。
 * 替代旧逻辑硬编码 period >= 160（lessons #103 / #133 的症状级修复改为根因方案）。
 *
 * 候选规则（满足任一即视为招新优惠 SKU）：
 *  - seasonality='rolling' 且 SKU.period >= 160（4×40 课时滚动 = 1 学年）
 *  - seasonality='seasonal' 且 SKU 期模板 allowedSeasons 并集覆盖 {spring,summer,autumn,winter} 且总课时 >= 120
 *
 * 入参（body）：
 *  - { dryRun?: boolean = true }   默认 dry-run 仅返回候选清单
 *  - dryRun=false 时实际写入 isAnnualPlan=true
 *
 * 出参：
 *  - { scanned, candidates: [{ id, name, period, seasonality, reason }], updated, dryRun }
 *
 * 仅 super_admin 可调（一次性脚本，避免误触）
 */
async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    if (!isSuperAdmin(ctx.roles)) {
      return error("FORBIDDEN", "仅 super_admin 可调用回填", 403);
    }
    const body = await request.json().catch(() => ({}));
    const dryRun = body?.dryRun !== false; // 默认 true

    const skus = await prisma.courseSku.findMany({
      where: { isAnnualPlan: false, status: 1 },
      include: { periodTemplates: { select: { allowedSeasons: true, periodHours: true } } },
    });

    const SEASONS = ["spring", "summer", "autumn", "winter"];
    type Candidate = { id: string; name: string | null; period: number; seasonality: string; reason: string };
    const candidates: Candidate[] = [];

    for (const sku of skus) {
      if (sku.seasonality === "rolling") {
        if (sku.period >= 160) {
          candidates.push({
            id: sku.id, name: sku.name, period: sku.period,
            seasonality: "rolling",
            reason: `rolling ≥ 160 课时（实际 ${sku.period}）`,
          });
        }
        continue;
      }
      if (sku.seasonality === "seasonal") {
        const seasonSet = new Set<string>();
        let totalHours = 0;
        for (const tpl of sku.periodTemplates) {
          totalHours += tpl.periodHours;
          for (const s of (tpl.allowedSeasons ?? "").split(",").map((x) => x.trim()).filter(Boolean)) {
            seasonSet.add(s);
          }
        }
        const allSeasonsCovered = SEASONS.every((s) => seasonSet.has(s));
        if (allSeasonsCovered && totalHours >= 120) {
          candidates.push({
            id: sku.id, name: sku.name, period: sku.period,
            seasonality: "seasonal",
            reason: `seasonal 全季覆盖 + 总课时 ${totalHours} ≥ 120`,
          });
        }
      }
    }

    let updated = 0;
    if (!dryRun && candidates.length > 0) {
      const result = await prisma.courseSku.updateMany({
        where: { id: { in: candidates.map((c) => c.id) } },
        data: { isAnnualPlan: true },
      });
      updated = result.count;
    }

    return success({
      scanned: skus.length,
      candidates,
      candidatesCount: candidates.length,
      updated,
      dryRun,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "回填失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost);
