import { NextRequest } from "next/server";
import { withMiniAuth, type MiniAuthContext } from "@/lib/mini-auth";
import { success, error } from "@/lib/api-response";
import { generateUploadToken, getSizeLimit, ALLOWED_MIME_TYPES } from "@/lib/qiniu";

/** POST /api/wechat/mini/upload/token — 小程序端获取七牛云直传 Token */
async function handlePost(request: NextRequest, _ctx: MiniAuthContext) {
  try {
    const body = await request.json();
    const { contentType, folder = "system/uploads", fileSize } = body as {
      contentType: string;
      folder?: string;
      fileSize?: number;
    };

    if (!contentType || !ALLOWED_MIME_TYPES.has(contentType)) {
      return error("VALIDATION_ERROR", `不支持的文件类型: ${contentType}`);
    }

    const limit = getSizeLimit(contentType);
    if (fileSize && fileSize > limit) {
      return error("VALIDATION_ERROR", `文件大小超过限制 (${Math.round(limit / 1024 / 1024)}MB)`);
    }

    const result = generateUploadToken({
      folder,
      contentType,
      fileSize: fileSize || limit,
    });

    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "生成上传凭证失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withMiniAuth(handlePost);
