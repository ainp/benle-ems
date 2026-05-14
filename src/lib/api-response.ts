import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";

/** 统一 API 响应格式 */
export interface ApiResponse<T = unknown> {
  success: boolean;
  data: T;
  error?: {
    code: string;
    message: string;
  };
  meta?: {
    page: number;
    pageSize: number;
    total: number;
  };
}

// 默认缓存控制：私有 + 不缓存（适合有状态的后台管理 API）
const DEFAULT_CACHE_HEADERS = {
  "Cache-Control": "private, no-store",
};

// 字典类数据的缓存头：浏览器侧私有缓存 5 分钟，5 分钟内命中则直接走本地缓存
// 适用于极少变动的下拉数据：campuses / courses?simple / categories / roles 等
const DICT_CACHE_HEADERS = {
  "Cache-Control": "private, max-age=300, stale-while-revalidate=600",
};

/** 成功响应 */
export function success<T>(data: T, meta?: ApiResponse["meta"]) {
  const body: ApiResponse<T> = { success: true, data };
  if (meta) body.meta = meta;
  return NextResponse.json(body, { headers: DEFAULT_CACHE_HEADERS });
}

/** 字典数据成功响应：带 5 分钟浏览器私有缓存 */
export function successDict<T>(data: T) {
  return NextResponse.json({ success: true, data } satisfies ApiResponse<T>, {
    headers: DICT_CACHE_HEADERS,
  });
}

/** 分页成功响应 */
export function paginated<T>(
  data: T[],
  total: number,
  page: number,
  pageSize: number
) {
  return success(data, { page, pageSize, total });
}

/** 错误响应 */
export function error(code: string, message: string, status = 400) {
  return NextResponse.json(
    {
      success: false,
      data: null,
      error: { code, message },
    } satisfies ApiResponse,
    { status, headers: DEFAULT_CACHE_HEADERS }
  );
}

/**
 * 兜底服务端异常：识别 Prisma 错误 → 友好文案 + 日志保留细节，
 * 普通业务 Error 保留 message，未知异常用 fallback。
 *
 * Why: Prisma 错误的 message 直接吐到 toast 会暴露表名/SQL 细节。用 instanceof 比
 * constructor.name 嗅探更稳（不依赖 minifier 保留类名）。
 */
export function serverError(e: unknown, fallback = "操作失败，请稍后重试") {
  if (
    e instanceof Prisma.PrismaClientKnownRequestError ||
    e instanceof Prisma.PrismaClientUnknownRequestError ||
    e instanceof Prisma.PrismaClientRustPanicError ||
    e instanceof Prisma.PrismaClientInitializationError ||
    e instanceof Prisma.PrismaClientValidationError
  ) {
    console.error("[prisma error]", e);
    return error("DATABASE_ERROR", "数据访问异常，请稍后重试或联系管理员", 500);
  }
  if (e instanceof Error) {
    return error("INTERNAL_ERROR", e.message || fallback, 500);
  }
  console.error("[unknown error]", e);
  return error("INTERNAL_ERROR", fallback, 500);
}

/** 未认证 */
export function unauthorized(message = "未登录或登录已过期") {
  return error("UNAUTHORIZED", message, 401);
}

/** 无权限 */
export function forbidden(message = "无权限访问") {
  return error("FORBIDDEN", message, 403);
}

/** 未找到 */
export function notFound(message = "资源不存在") {
  return error("NOT_FOUND", message, 404);
}

/** 解析分页参数 */
export function parsePagination(searchParams: URLSearchParams) {
  const page = Math.max(1, Number(searchParams.get("page")) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(searchParams.get("pageSize")) || 20));
  return { page, pageSize, skip: (page - 1) * pageSize };
}

/** 应用校区数据隔离 */
export function enforceCampusScope(campusId: string | null) {
  if (!campusId) {
    throw new Error("必须选择校区");
  }
  return { campusId };
}
