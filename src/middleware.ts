import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

/** 公共路由（无需认证） */
const PUBLIC_PATHS = ["/login", "/api/auth", "/api/health", "/api/file", "/api/wechat/mp/callback", "/api/wechat/mini", "/api/payments/wechat/notify", "/api/payments/alipay/notify", "/sign", "/api/sign"];

function isPublicPath(pathname: string): boolean {
  if (PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(p + "/"))) return true;
  // 微信公众号域名校验文件 MP_verify_xxx.txt 必须公开可访问
  if (/^\/MP_verify_[A-Za-z0-9]+\.txt$/.test(pathname)) return true;
  return false;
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
    // 页面路由 → 重定向到登录页（仅当目标非首页时附带 callbackUrl，避免 ?callbackUrl=%2F 冗余）
    const loginUrl = new URL("/login", request.url);
    if (pathname !== "/") loginUrl.searchParams.set("callbackUrl", pathname);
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
