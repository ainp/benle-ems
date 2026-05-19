import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error } from "@/lib/api-response";
import { resolveCampusFilter, CampusForbiddenError } from "@/lib/campus-scope";
import { isHomeRole, type HomeRole } from "@/lib/home-role";
import {
  collectHomeSummary,
  inferHomeRole,
  type HomeSummary,
} from "@/services/home-summary.service";

const CACHE_WINDOW_MS = 30_000;

interface CacheEntry {
  at: number;
  value: HomeSummary;
}

/**
 * 内存级 30s 微缓存。
 * Why: 首页刷新频繁、各 widget 数据复杂聚合，30s 内重复命中可直接返回避免重算。
 * 注意：standalone 多 worker 各自一份，命中率有限但能挡住 SPA 内频繁 mount/unmount 触发的重复请求。
 */
const cache = new Map<string, CacheEntry>();

function cacheKey(userId: string, role: HomeRole, campusId: string | undefined): string {
  return `${userId}|${role}|${campusId ?? "_"}`;
}

async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;

    let campusId: string | undefined;
    try {
      campusId = resolveCampusFilter(ctx, sp.get("campusId"));
    } catch (e) {
      if (e instanceof CampusForbiddenError) return error("FORBIDDEN", e.message, 403);
      throw e;
    }

    const requestedRole = sp.get("role");
    const role: HomeRole = isHomeRole(requestedRole) ? requestedRole : inferHomeRole(ctx);

    // 非超级管理员尝试切换到 admin 视角 → 拒绝（防越权）
    if (role === "admin" && !ctx.isSuperAdmin) {
      return error("FORBIDDEN", "无权限查看全公司视图", 403);
    }

    const key = cacheKey(ctx.userId, role, campusId);
    const now = Date.now();
    const hit = cache.get(key);
    if (hit && now - hit.at < CACHE_WINDOW_MS) {
      return success({ ...hit.value, meta: { cached: true, generatedAt: hit.at } });
    }

    const summary = await collectHomeSummary(ctx, role, { campusId });
    cache.set(key, { at: now, value: summary });

    return success({ ...summary, meta: { cached: false, generatedAt: now } });
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询首页数据失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet);
