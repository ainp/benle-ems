/**
 * Bull Board UI 反向代理（仅 super_admin）
 *
 * 把 /admin/jobs/board/* 的请求转发到内部 expressApp（127.0.0.1:3003）。
 * 鉴权由 Next.js 端完成；内部 expressApp 不做鉴权（仅 127.0.0.1）。
 *
 * 注意：本路由放在 src/app/admin/ 而非 (dashboard) 路由组下，
 * 避开 (dashboard)/layout.tsx 的 React 渲染包裹（Bull Board 是独立 HTML UI）。
 */

import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isSuperAdmin, type RoleCode } from "@/lib/permissions";
import { getBullBoardInternalUrl, getBullBoardBasePath } from "@/lib/jobs/bull-board";

async function forward(req: NextRequest): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return new NextResponse("未登录", { status: 401 });
  }
  const roles = (session.user.roles ?? []) as RoleCode[];
  if (!isSuperAdmin(roles)) {
    return new NextResponse("仅 super_admin 可访问任务管理 UI", { status: 403 });
  }

  const url = new URL(req.url);
  // 把 /admin/jobs/board/<rest> 完整路径转发给内部 expressApp
  // expressApp 用 getBullBoardBasePath() 作 basePath，所以转发的路径要包含完整 base
  const target = `${getBullBoardInternalUrl()}${url.pathname}${url.search}`;

  try {
    const headers = new Headers(req.headers);
    headers.delete("host");
    headers.delete("cookie"); // 内部 expressApp 不需要 NextAuth cookie
    const init: RequestInit = {
      method: req.method,
      headers,
      redirect: "manual",
    };
    if (req.method !== "GET" && req.method !== "HEAD") {
      init.body = await req.arrayBuffer();
      // duplex 兼容 Node 20 fetch
      // @ts-expect-error duplex not in stable types
      init.duplex = "half";
    }
    const upstream = await fetch(target, init);
    const respHeaders = new Headers(upstream.headers);
    // 内部 expressApp 默认会设 transfer-encoding: chunked，去掉避免与 Next.js 冲突
    respHeaders.delete("transfer-encoding");
    respHeaders.delete("content-encoding"); // 防止 Next.js 双重压缩
    return new NextResponse(upstream.body, {
      status: upstream.status,
      headers: respHeaders,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return new NextResponse(`Bull Board sidecar 不可达：${msg}\n（提示：检查 instrumentation 启动日志）`, {
      status: 502,
    });
  }
}

export async function GET(req: NextRequest) { return forward(req); }
export async function POST(req: NextRequest) { return forward(req); }
export async function PUT(req: NextRequest) { return forward(req); }
export async function PATCH(req: NextRequest) { return forward(req); }
export async function DELETE(req: NextRequest) { return forward(req); }

export const dynamic = "force-dynamic";
