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
import { env } from "./env";
import { prisma } from "./prisma";

// 用 env.AUTH_SECRET（启动期 zod 已强校验 min 16）。删去 "fallback-secret-key" 兜底——
// 一旦该兜底在某 misconfig 下生效，全部 mini token 可被任意伪造（P3-3）。
const JWT_SECRET_KEY = new TextEncoder().encode(env.AUTH_SECRET);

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

      // 撤销复查（P3-4）：mini token 7 天自包含、不回查 DB，停用/删除的员工或注销的家长会有最长
      // 7 天访问窗口。这里加一次 PK 状态复查（停用即拒），关掉该窗口。一次索引主键查询，开销可忽略。
      const active = await assertMiniUserActive(ctx);
      if (!active) return unauthorized("账号状态已变更，请重新登录");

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

/** Mini 撤销复查：员工查 User.status=1 且未删除；家长查 MemberUser.status=1。
 *  停用/删除/注销 → 返回 false（路由层据此拒绝），消除 7 天 token 的撤销盲窗（P3-4）。
 */
async function assertMiniUserActive(ctx: MiniAuthContext): Promise<boolean> {
  if (ctx.userType === "parent") {
    const m = await prisma.memberUser.findUnique({
      where: { id: ctx.userId },
      select: { status: true },
    });
    return !!m && m.status === 1;
  }
  const u = await prisma.user.findUnique({
    where: { id: ctx.userId },
    select: { status: true, deletedAt: true },
  });
  return !!u && u.status === 1 && !u.deletedAt;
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

/** 家长归属校验：家长访问/提交某 studentId 的数据时，studentId 必须在其 JWT 的 studentIds 内。
 *  防止家长传任意 studentId 越权读写他人孩子作业（IDOR）。
 *
 *  设计：仅约束 userType=parent；staff 由各端点自己的 staff/owns-class 守卫管理，此处直通返回 null。
 *  家长 getMiniOrgScope 返回 orgScopeAll=true，service 层 org 守卫对家长形同虚设，
 *  故家长侧的行级隔离必须在路由层用本守卫显式兜底（与 approvals/annotate 同款思路）。
 */
export function assertParentOwnsStudent(
  ctx: MiniAuthContext,
  studentId: string,
): NextResponse | null {
  if (ctx.userType !== "parent") return null;
  if (!ctx.studentIds?.includes(studentId)) {
    return forbidden("无权访问该学生数据");
  }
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
