import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

/** 公共路由（无需认证） */
const PUBLIC_PATHS = ["/login", "/api/auth", "/api/health", "/api/wechat/mp/callback", "/api/wechat/mini"];

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(p + "/"));
}

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // 检查 Next-Auth session token cookie（JWT 策略使用此 cookie）
  // 生产环境 HTTPS 下 cookie 名为 __Secure-authjs.session-token
  // 开发环境 HTTP 下 cookie 名为 authjs.session-token
  const sessionToken =
    request.cookies.get("__Secure-authjs.session-token")?.value ||
    request.cookies.get("authjs.session-token")?.value;

  const isLoggedIn = !!sessionToken;
  const isPublic = isPublicPath(pathname);

  // 未登录访问受保护路由
  if (!isLoggedIn && !isPublic) {
    // API 路由返回 401 JSON（而非重定向）
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        { success: false, error: { code: "UNAUTHORIZED", message: "未登录" } },
        { status: 401 }
      );
    }
    // 页面路由 → 重定向到登录页
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("callbackUrl", pathname);
    return NextResponse.redirect(loginUrl);
  }

  // 已登录访问登录页 → 重定向到首页
  if (isLoggedIn && pathname === "/login") {
    return NextResponse.redirect(new URL("/", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    // 匹配所有页面和 API 路由，排除静态资源
    "/((?!_next/static|_next/image|favicon.ico).*)",
  ],
};
