import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, forbidden, serverError } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";
import { getOrgScope, withOrgScope, assertOrgAccess } from "@/lib/org-scope";

/**
 * POST /api/admin/dev-test-org-scope
 *
 * M2.2-i helper 验证：
 *   - getOrgScope 三态（all / restricted / empty）
 *   - withOrgScope 正确追加 organizationId
 *   - assertOrgAccess 三态
 *   - 真实 query 用 withOrgScope 在 super_admin 下结果 == 不加 scope
 *   - 真实 query 用 withOrgScope 在伪造 ctx（orgIds=[fake]）下返回 0 行
 *
 * 仅 dev + super_admin 可调
 */

interface CaseResult {
  name: string;
  expected: string;
  actual?: string;
  ok: boolean;
}

async function handlePost(_req: NextRequest, ctx: AuthContext) {
  const dbUrl = process.env.DATABASE_URL ?? "";
  if (dbUrl.includes("ems_prod")) {
    return forbidden("dev-only 测试端点（检测到 prod DATABASE_URL）");
  }
  if (!isSuperAdmin(ctx.roles)) {
    return forbidden("仅 super_admin 可调用");
  }

  const cases: CaseResult[] = [];

  try {
    const hq = await prisma.organization.findUnique({ where: { code: "HQ" } });
    if (!hq) {
      return success({ cases: [{ name: "no-hq", expected: "HQ", actual: "null", ok: false }], total: 1, passed: 0, allOk: false });
    }

    // ===== 1. getOrgScope: super_admin（当前调用者）应得 all=true =====
    const sScope = getOrgScope(ctx);
    cases.push({
      name: "getOrgScope(super_admin) → all=true",
      expected: "all=true",
      actual: `all=${sScope.all}`,
      ok: sScope.all === true,
    });

    // ===== 2. getOrgScope: 模拟受限用户（orgIds=[HQ.id], orgScopeAll=false） =====
    const limitedCtx = { orgIds: [hq.id], orgScopeAll: false };
    const lScope = getOrgScope(limitedCtx);
    cases.push({
      name: "getOrgScope(orgIds=[HQ]) → all=false orgIds=[HQ]",
      expected: `all=false orgIds=[${hq.id}]`,
      actual: `all=${lScope.all} orgIds=[${lScope.orgIds.join(",")}]`,
      ok: lScope.all === false && lScope.orgIds.length === 1 && lScope.orgIds[0] === hq.id,
    });

    // ===== 3. getOrgScope: 受限但 orgIds 为空 → all=false orgIds=[] =====
    const emptyCtx = { orgIds: [], orgScopeAll: false };
    const eScope = getOrgScope(emptyCtx);
    cases.push({
      name: "getOrgScope(orgIds=[], scopeAll=false) → all=false orgIds=[]",
      expected: "all=false orgIds=[]",
      actual: `all=${eScope.all} orgIds=[${eScope.orgIds.join(",")}]`,
      ok: eScope.all === false && eScope.orgIds.length === 0,
    });

    // ===== 4. withOrgScope: super_admin 直通（不加 organizationId） =====
    const w1 = withOrgScope({ deletedAt: null }, ctx);
    cases.push({
      name: "withOrgScope(super_admin) → 不追加 organizationId",
      expected: "{deletedAt:null}",
      actual: JSON.stringify(w1),
      ok: !("organizationId" in w1),
    });

    // ===== 5. withOrgScope: 受限 → organizationId.in=[HQ.id] =====
    const w2 = withOrgScope({ deletedAt: null }, limitedCtx);
    cases.push({
      name: "withOrgScope(limited) → organizationId.in=[HQ]",
      expected: "organizationId.in=[HQ]",
      actual: JSON.stringify(w2.organizationId),
      ok: w2.organizationId?.in?.length === 1 && w2.organizationId.in[0] === hq.id,
    });

    // ===== 6. withOrgScope: orgIds 空 → in=["__NO_ORG__"] （防降级 TRUE） =====
    const w3 = withOrgScope({ deletedAt: null }, emptyCtx);
    cases.push({
      name: "withOrgScope(empty) → in=[__NO_ORG__]（防降级 TRUE）",
      expected: '["__NO_ORG__"]',
      actual: JSON.stringify(w3.organizationId?.in),
      ok: w3.organizationId?.in?.[0] === "__NO_ORG__",
    });

    // ===== 7. 实际 query：super_admin 下 withOrgScope 结果 == 不加 scope =====
    const baselineCount = await prisma.campus.count({ where: { deletedAt: null } });
    const scopedAllCount = await prisma.campus.count({ where: withOrgScope({ deletedAt: null }, ctx) });
    cases.push({
      name: "campus.count(super_admin) baseline == scoped",
      expected: String(baselineCount),
      actual: String(scopedAllCount),
      ok: baselineCount === scopedAllCount,
    });

    // ===== 8. 实际 query：伪造 ctx（orgIds=[fake]）应得 0 =====
    const fakeCtx = { orgIds: ["fake-org-id-xxx"], orgScopeAll: false };
    const fakeCount = await prisma.campus.count({ where: withOrgScope({ deletedAt: null }, fakeCtx) });
    cases.push({
      name: "campus.count(orgIds=[fake]) === 0",
      expected: "0",
      actual: String(fakeCount),
      ok: fakeCount === 0,
    });

    // ===== 9. 实际 query：受限 orgIds=[HQ] 应得 baselineCount（单租户期 HQ 即全部） =====
    const hqCount = await prisma.campus.count({ where: withOrgScope({ deletedAt: null }, limitedCtx) });
    cases.push({
      name: "campus.count(orgIds=[HQ]) === baseline（单租户期）",
      expected: String(baselineCount),
      actual: String(hqCount),
      ok: hqCount === baselineCount,
    });

    // ===== 10. assertOrgAccess =====
    const a1 = assertOrgAccess(ctx, hq.id);
    cases.push({ name: "assertOrgAccess(super_admin, HQ.id) → true", expected: "true", actual: String(a1), ok: a1 === true });
    const a2 = assertOrgAccess(limitedCtx, hq.id);
    cases.push({ name: "assertOrgAccess(orgIds=[HQ], HQ.id) → true", expected: "true", actual: String(a2), ok: a2 === true });
    const a3 = assertOrgAccess(limitedCtx, "fake-org-id");
    cases.push({ name: "assertOrgAccess(orgIds=[HQ], fake) → false", expected: "false", actual: String(a3), ok: a3 === false });
    const a4 = assertOrgAccess(emptyCtx, null);
    cases.push({ name: "assertOrgAccess(empty, null) → false", expected: "false", actual: String(a4), ok: a4 === false });

    // ===== 11. ctx 自身字段健全 =====
    cases.push({
      name: "ctx.orgScopeAll === true (super_admin 已 backfill HQ.hq_admin)",
      expected: "true",
      actual: String(ctx.orgScopeAll),
      ok: ctx.orgScopeAll === true,
    });
    cases.push({
      name: "ctx.orgIds 包含 HQ.id（super_admin 也写一份）",
      expected: `[..., ${hq.id}]`,
      actual: JSON.stringify(ctx.orgIds),
      ok: ctx.orgIds.includes(hq.id),
    });
    cases.push({
      name: "ctx.scopeRoles 含 'hq_admin'",
      expected: "[..., 'hq_admin']",
      actual: JSON.stringify(ctx.scopeRoles),
      ok: ctx.scopeRoles.includes("hq_admin"),
    });

    const total = cases.length;
    const passed = cases.filter((c) => c.ok).length;
    return success({ cases, total, passed, allOk: passed === total, hqId: hq.id });
  } catch (e) {
    return serverError(e, "测试失败");
  }
}

export const POST = withAuth(handlePost, { permission: "settings:write" });
