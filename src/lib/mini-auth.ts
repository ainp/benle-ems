/**
 * 小程序 JWT 认证中间件
 * 独立于 Next-Auth 的认证体系，专门给小程序 API 使用
 */

import { SignJWT, jwtVerify } from "jose";
import { NextRequest, NextResponse } from "next/server";
import { unauthorized, forbidden } from "./api-response";
import { runWithRlsContext } from "./prisma-rls-context";
import { ENABLE_RLS } from "./prisma-rls";
import { getMiniOrgScope } from "./mini-org-scope";

const JWT_SECRET_KEY = new TextEncoder().encode(
  process.env.AUTH_SECRET || "fallback-secret-key"
);

/** JWT payload 结构 */
export interface MiniTokenPayload {
  userId: string;
  userType: "staff" | "parent"; // staff=老师/管理员(User), parent=家长(MemberUser)
  roles: string[];
  campusIds: string[];
  studentIds?: string[]; // 家长关联的学生 ID 列表
}

/** 签发小程序 JWT（有效期7天） */
export async function signMiniToken(payload: MiniTokenPayload): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(JWT_SECRET_KEY);
}

/** 验证小程序 JWT */
export async function verifyMiniToken(token: string): Promise<MiniTokenPayload> {
  const { payload } = await jwtVerify(token, JWT_SECRET_KEY);
  return {
    userId: payload.userId as string,
    userType: (payload.userType as "staff" | "parent") || "staff",
    roles: payload.roles as string[] || [],
    campusIds: payload.campusIds as string[] || [],
    studentIds: payload.studentIds as string[] | undefined,
  };
}

/** 小程序认证上下文 */
export interface MiniAuthContext {
  userId: string;
  userType: "staff" | "parent";
  roles: string[];
  campusIds: string[];
  studentIds?: string[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type RouteContext = { params: Promise<any> };

/** 无动态路由参数的 handler */
type HandlerWithoutParams = (request: NextRequest, ctx: MiniAuthContext) => Promise<NextResponse>;

/** 有动态路由参数的 handler */
type HandlerWithParams<T extends RouteContext> = (request: NextRequest, ctx: MiniAuthContext, routeCtx: T) => Promise<NextResponse>;

/** 小程序 API 认证包装器 — 无参数 */
export function withMiniAuth(
  handler: HandlerWithoutParams
): (request: NextRequest) => Promise<NextResponse>;

/** 小程序 API 认证包装器 — 有参数 */
export function withMiniAuth<T extends RouteContext>(
  handler: HandlerWithParams<T>
): (request: NextRequest, routeContext: T) => Promise<NextResponse>;

/** 实现 */
export function withMiniAuth(
  handler: HandlerWithoutParams | HandlerWithParams<RouteContext>
) {
  return async (request: NextRequest, routeContext?: RouteContext): Promise<NextResponse> => {
    try {
      const authHeader = request.headers.get("Authorization");
      if (!authHeader?.startsWith("Bearer ")) {
        return unauthorized("缺少认证令牌");
      }

      const token = authHeader.slice(7);
      const payload = await verifyMiniToken(token);

      const ctx: MiniAuthContext = {
        userId: payload.userId,
        userType: payload.userType,
        roles: payload.roles,
        campusIds: payload.campusIds,
        studentIds: payload.studentIds,
      };

      // M2.6 阶段 1：派生并存入 RLS 上下文。
      // flag-off 时跳过派生（避免给所有 mini 读路径加一次 DB query），run bypass 占位（无消费者）。
      let rlsCtx: { orgId: string | null; bypass: boolean } = { orgId: null, bypass: true };
      if (ENABLE_RLS) {
        const scope = await getMiniOrgScope(ctx);
        if (scope.orgScopeAll) {
          rlsCtx = { orgId: null, bypass: true };
        } else {
          // 受限多-org fail-closed（与 withAuth 同口径，铁律 12）
          if (scope.orgIds.length > 1) {
            return forbidden("多 Organization 用户暂不支持（RLS 单值上下文）");
          }
          rlsCtx = { orgId: scope.orgIds[0] ?? null, bypass: false };
        }
      }

      // M2.6 阶段 5 影子期被动埋点（只读，与 withAuth 同款，铁律 9 同源）：
      // 非 bypass 又无 org（scope.orgIds[0] 为空）→ hook 注入 __NO_ORG__ → 全 0 行。出口判据通道 A。
      if (ENABLE_RLS && !rlsCtx.bypass && !rlsCtx.orgId) {
        console.warn(
          `[rls-shadow][ctx-missing] path=${request.nextUrl?.pathname ?? "?"} userId=${ctx.userId} userType=${ctx.userType} (mini)`,
        );
      }

      return await runWithRlsContext(rlsCtx, async () => {
        if (routeContext !== undefined) {
          return await (handler as HandlerWithParams<RouteContext>)(request, ctx, routeContext);
        }
        return await (handler as HandlerWithoutParams)(request, ctx);
      });
    } catch (e) {
      console.error("[withMiniAuth] 认证失败:", e);
      return unauthorized("认证令牌无效或已过期");
    }
  };
}

/** 校英 SchoolIn 角色守卫：仅允许 staff + sales/super_admin/campus_admin
 *  PC 端走 permission=schoolin:read，Mini 端没有 permission 系统所以直接检查 roles
 */
export function assertSchoolInSalesRole(ctx: MiniAuthContext): NextResponse | null {
  if (ctx.userType !== "staff") return forbidden("校英功能仅对销售开放");
  const allowed = ["sales", "super_admin", "campus_admin"];
  if (!ctx.roles.some((r) => allowed.includes(r))) return forbidden("校英功能仅对销售开放");
  return null;
}

/** 销售线索看板角色守卫：对齐 PC 端 marketing:read（sales/super_admin/campus_admin/receptionist）。
 *  教师/财务/家长不能访问。
 */
export function assertMarketingRole(ctx: MiniAuthContext): NextResponse | null {
  if (ctx.userType !== "staff") return forbidden("仅员工可访问销售线索");
  const allowed = ["sales", "super_admin", "campus_admin", "receptionist"];
  if (!ctx.roles.some((r) => allowed.includes(r))) return forbidden("您的角色无权访问销售线索");
  return null;
}

/** Mini 数据范围：纯销售看自己（返回 userId），其它角色返回 null（不过滤）。
 *  对齐 PC 端 getDataScope() 但适配 mini ctx 形态。
 */
export function getMiniSalesScope(ctx: MiniAuthContext): string | null {
  const r = ctx.roles;
  const isPureSales =
    r.includes("sales") && !r.includes("super_admin") && !r.includes("campus_admin");
  return isPureSales ? ctx.userId : null;
}
