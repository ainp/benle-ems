import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error } from "@/lib/api-response";
import { signPrivateUrl, QINIU_CDN_URL } from "@/lib/qiniu";

/**
 * POST /api/upload/sign — 批量签名私有 Bucket 文件 URL
 *
 * 请求体: { urls: string[] }
 *   - 支持 "/api/file/{key}" 格式（提取 key）
 *   - 支持 "{CDN_URL}/{key}" 格式（提取 key）
 *   - 支持纯 key（如 "homework/content/20260418/abc.jpg"）
 *
 * 响应: { success: true, data: { [originalUrl]: signedUrl } }
 */
async function handlePost(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();
    const { urls } = body as { urls: string[] };

    if (!Array.isArray(urls) || urls.length === 0) {
      return error("VALIDATION_ERROR", "urls 必须为非空数组");
    }
    if (urls.length > 50) {
      return error("VALIDATION_ERROR", "单次最多签名 50 个 URL");
    }

    const result: Record<string, string> = {};
    const apiFilePrefix = "/api/file/";

    for (const url of urls) {
      if (!url || typeof url !== "string") continue;

      let key: string;
      if (url.startsWith(apiFilePrefix)) {
        // "/api/file/homework/content/..." → 提取 key
        key = url.slice(apiFilePrefix.length);
      } else if (QINIU_CDN_URL && url.startsWith(QINIU_CDN_URL)) {
        // "https://cdn.xxx.com/homework/content/..." → 提取 key
        key = url.slice(QINIU_CDN_URL.length + 1);
      } else if (!url.startsWith("http") && !url.startsWith("/")) {
        // 纯 key: "homework/content/20260418/abc.jpg"
        key = url;
      } else {
        // 无法识别的格式，原样返回
        result[url] = url;
        continue;
      }

      try {
        result[url] = signPrivateUrl(key, 3600);
      } catch {
        result[url] = url;
      }
    }

    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "签名失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost);
