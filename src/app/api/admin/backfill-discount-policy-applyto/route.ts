import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/api-response";

/**
 * POST /api/admin/backfill-discount-policy-applyto
 *
 * 一次性数据迁移：把"自定义金额类"优惠政策（type=1 且 value=0）的 applyTo 从 tuition 改为 all。
 * 解决「自定义减免金额 > 学费总和」时被学费上限封顶、教材费未参与减免的 bug。
 *
 * 命中条件：type=1 AND value=0 AND applyTo='tuition'
 * 涉及政策：总经理优惠、教师子女、大客户/企业优惠、公关优惠、二胎子女、特殊类别等
 *
 * 不动：
 * - 员工子女（type=2，分摊已内置"先学费、溢出教材"）
 * - 二胎招新优惠教材减免（applyTo=textbook，整额清零）
 *
 * 仅 super_admin / campus_admin 可调。
 */
async function handlePost(_req: NextRequest, _ctx: AuthContext) {
  try {
    const candidates = await prisma.discountPolicy.findMany({
      where: { type: 1, value: 0, applyTo: "tuition" },
      select: { id: true, name: true, applyTo: true },
    });

    const updated: Array<{ id: string; name: string; oldApplyTo: string }> = [];

    for (const p of candidates) {
      await prisma.discountPolicy.update({
        where: { id: p.id },
        data: { applyTo: "all" },
      });
      updated.push({ id: p.id, name: p.name, oldApplyTo: p.applyTo });
    }

    return success({
      scanned: candidates.length,
      updated: updated.length,
      policies: updated,
    });
  } catch (e) {
    return error(
      "INTERNAL_ERROR",
      e instanceof Error ? e.message : "迁移失败",
      500,
    );
  }
}

export const POST = withAuth(handlePost, { permission: "settings:write" });
