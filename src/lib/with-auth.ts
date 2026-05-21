import { NextRequest, NextResponse } from "next/server";
import type { Session } from "next-auth";
import { auth } from "./auth";
import { hasPermission, isSuperAdmin, getEffectiveRoles, type RoleCode } from "./permissions";
import { unauthorized, forbidden } from "./api-response";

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

      if (routeContext !== undefined) {
        return await (handler as HandlerWithParams<RouteContext>)(request, authCtx, routeContext);
      }
      return await (handler as HandlerWithoutParams)(request, authCtx);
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
