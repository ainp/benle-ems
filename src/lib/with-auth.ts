import { NextRequest, NextResponse } from "next/server";
import type { Session } from "next-auth";
import { auth } from "./auth";
import { hasPermission, isSuperAdmin, type RoleCode } from "./permissions";
import { unauthorized, forbidden } from "./api-response";

/** 认证上下文，注入到 handler 中 */
export interface AuthContext {
  session: Session;
  userId: string;
  roles: RoleCode[];
  campusIds: string[];
  isSuperAdmin: boolean;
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

      // 权限检查
      if (options?.permission && !hasPermission(roles, options.permission)) {
        return forbidden(`无权限: ${options.permission}`);
      }

      const authCtx: AuthContext = {
        session,
        userId: session.user.id,
        roles,
        campusIds,
        isSuperAdmin: isSuperAdmin(roles),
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
