import { NextRequest, NextResponse } from "next/server";
import type { Session } from "next-auth";
import { auth } from "./auth";
import { hasPermission, isSuperAdmin, getEffectiveRoles, type RoleCode } from "./permissions";
import { unauthorized, forbidden } from "./api-response";
import { runWithRlsContext } from "./prisma-rls-context";
import { ENABLE_RLS } from "./prisma-rls";

/** 认证上下文，注入到 handler 中 */
export interface AuthContext {
  session: Session;
  userId: string;
  roles: RoleCode[];
  campusIds: string[];
  isSuperAdmin: boolean;
  /** M2.2 加盟模式：可见 Organization id 集合（受限模式下 service 层用 withOrgScope 兜底过滤） */
  orgIds: string[];
  /** M2.2 加盟模式：true=可见所有 Organization（super_admin / hq_*）；false=仅 orgIds */
  orgScopeAll: boolean;
  /** M2.2 加盟模式：用户在各 Organization 内的 scopeRole（hq_admin / franchisee_owner 等） */
  scopeRoles: string[];
  /** M3-A：总部财务身份（super_admin OR hq_finance）— 用于生成/核销/重置月结的细粒度守卫 */
  isHqFinance: boolean;
}

interface WithAuthOptions {
  /** 权限标识，如 "marketing:read"。不传则只检查登录态 */
  permission?: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type RouteContext = { params: Promise<any> };

/** 无动态路由参数的 handler */
type HandlerWithoutParams = (request: NextRequest, ctx: AuthContext) => Promise<NextResponse>;

/** 有动态路由参数的 handler */
type HandlerWithParams<T extends RouteContext> = (request: NextRequest, ctx: AuthContext, routeCtx: T) => Promise<NextResponse>;

/** API 路由权限包装器 — 无动态路由参数 */
export function withAuth(
  handler: HandlerWithoutParams,
  options?: WithAuthOptions
): (request: NextRequest) => Promise<NextResponse>;

/** API 路由权限包装器 — 有动态路由参数 */
export function withAuth<T extends RouteContext>(
  handler: HandlerWithParams<T>,
  options?: WithAuthOptions
): (request: NextRequest, routeContext: T) => Promise<NextResponse>;

/** 实现 */
export function withAuth(
  handler: HandlerWithoutParams | HandlerWithParams<RouteContext>,
  options?: WithAuthOptions
) {
  return async (request: NextRequest, routeContext?: RouteContext): Promise<NextResponse> => {
    try {
      const session = await auth();

      if (!session?.user?.id) {
        return unauthorized();
      }

      const roles = (session.user.roles ?? []) as RoleCode[];
      const campusIds = session.user.campusIds ?? [];
      const scopeRoles = session.user.scopeRoles ?? [];

      // 权限检查：scopeRole 经 getEffectiveRoles 投影后与 user_roles 取并集再判定（M2.3d）
      if (options?.permission) {
        const effective = getEffectiveRoles(roles, scopeRoles);
        if (!hasPermission(effective, options.permission)) {
          return forbidden(`无权限: ${options.permission}`);
        }
      }

      const authCtx: AuthContext = {
        session,
        userId: session.user.id,
        roles,
        campusIds,
        isSuperAdmin: isSuperAdmin(roles),
        orgIds: session.user.orgIds ?? [],
        orgScopeAll: session.user.orgScopeAll ?? false,
        scopeRoles,
        isHqFinance: session.user.isHqFinance ?? false,
      };

      // M2.6 阶段 1：把 RLS 上下文存入 ALS（flag-off 时无消费者，零行为变化）。
      // bypass = orgScopeAll（super_admin / hq_*）；受限用户取单值 orgIds[0]。
      const rlsBypass = authCtx.orgScopeAll;
      // 受限多-org 用户：当前 prod 0 个；RLS current_org_id 单值不足以覆盖多 org，fail-closed
      // 拒绝（铁律 12，绝不静默降级成只看到一个 org）。仅 ENABLE_RLS=true 时拦，避免影响 flag-off 现状。
      if (ENABLE_RLS && !rlsBypass && authCtx.orgIds.length > 1) {
        return forbidden("多 Organization 用户暂不支持（RLS 单值上下文）");
      }
      const rlsOrgId = rlsBypass ? null : authCtx.orgIds[0] ?? null;

      // M2.6 阶段 5 影子期被动埋点（只读）：非 bypass 又无 org → withRlsInjection hook 将注入
      // current_org_id=__NO_ORG__ → 12 张 RLS 表全部 0 行（真实漏报/数据缺失信号；cron 独立连接探测不到，
      // 唯有在请求侧捕获）。不改鉴权结果、不抛错、不写库、零额外 DB 往返；正常态 0 命中即零开销。
      // 出口判据通道 A：prod `docker logs app-claude | grep '[rls-shadow][ctx-missing]'` 连续 14 天为空。
      if (ENABLE_RLS && !rlsBypass && !rlsOrgId) {
        console.warn(
          `[rls-shadow][ctx-missing] path=${request.nextUrl?.pathname ?? "?"} userId=${authCtx.userId} roles=${roles.join(",")}`,
        );
      }

      return await runWithRlsContext({ orgId: rlsOrgId, bypass: rlsBypass }, async () => {
        if (routeContext !== undefined) {
          return await (handler as HandlerWithParams<RouteContext>)(request, authCtx, routeContext);
        }
        return await (handler as HandlerWithoutParams)(request, authCtx);
      });
    } catch (e) {
      console.error("[withAuth] 认证异常:", e);
      return unauthorized("认证服务异常");
    }
  };
}

/** 校区访问验证工具函数 */
export function validateCampusAccess(ctx: AuthContext, campusId: string | null | undefined): boolean {
  if (!campusId) return true;
  if (ctx.isSuperAdmin) return true;
  return ctx.campusIds.includes(campusId);
}
