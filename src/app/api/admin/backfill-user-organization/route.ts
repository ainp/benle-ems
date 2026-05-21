import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, error, forbidden, serverError } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";

/**
 * POST /api/admin/backfill-user-organization
 *
 * M2.1 加盟模式用户层回填（plan_franchise.md §4.1）：
 *  - 现有 super_admin 角色用户 → 挂 UserOrganization(HQ, scopeRole='hq_admin')
 *  - 其他校区角色（campus_admin/sales/teacher/receptionist/finance）不挂 UserOrganization，
 *    M2.2 getOrgScope 会从 UserCampus → Campus.organizationId 派生
 *
 * Why 只挂 super_admin：plan §4.1 明确「super_admin 重新定义为平台超管 = HQ 工程师」，
 *   单租户期间该角色既是 HQ 运营总监又是 hq_admin；其他校区角色行为零变化。
 *
 * 入参（body）：
 *  - { dryRun?: boolean = true }
 *
 * 出参：
 *  - { hqOrgId, dryRun, beforeCounts, updatedCount }
 *
 * 仅 super_admin 可调
 */
async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    if (!isSuperAdmin(ctx.roles)) {
      return forbidden("仅 super_admin 可调用回填");
    }
    const body = await request.json().catch(() => ({}));
    const dryRun = body?.dryRun !== false;

    const hq = await prisma.organization.findUnique({ where: { code: "HQ" } });
    if (!hq) {
      return error(
        "NO_HQ",
        "HQ Organization 不存在，请先执行 /api/admin/backfill-organization-layer 创建总部",
      );
    }

    // 找到所有"应挂 UserOrganization 但未挂"的 super_admin 用户
    const candidates = await prisma.user.findMany({
      where: {
        deletedAt: null,
        userRoles: { some: { role: { code: "super_admin" } } },
        userOrganizations: { none: { organizationId: hq.id } },
      },
      select: { id: true, username: true },
    });

    const beforeCounts = {
      hqId: hq.id,
      candidateSuperAdmins: candidates.length,
      totalUserOrgs: await prisma.userOrganization.count(),
    };

    let updatedCount = 0;
    if (!dryRun && candidates.length > 0) {
      const res = await prisma.userOrganization.createMany({
        data: candidates.map((u) => ({
          userId: u.id,
          organizationId: hq.id,
          scopeRole: "hq_admin",
        })),
        skipDuplicates: true,
      });
      updatedCount = res.count;
    }

    return success({
      hqOrgId: hq.id,
      dryRun,
      beforeCounts,
      candidates: candidates.map((u) => ({ id: u.id, username: u.username })),
      updatedCount,
      note: dryRun
        ? "dry-run 模式：未执行任何写入。传 { dryRun: false } 实际执行。"
        : "执行完成。再次调用 dry-run 验证 candidateSuperAdmins 应为 0。",
    });
  } catch (e) {
    return serverError(e, "回填失败");
  }
}

export const POST = withAuth(handlePost);
