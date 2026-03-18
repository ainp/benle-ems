import { NextRequest } from "next/server";
import { uploadFile, getPresignedUploadUrl } from "@/services/upload.service";
import { success, error } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";

/** POST /api/upload — 上传文件（仅需登录） */
async function handlePost(request: NextRequest, _ctx: AuthContext) {
  try {
    const contentType = request.headers.get("content-type") || "";

    // 预签名模式：客户端请求上传 URL
    if (contentType === "application/json") {
      const body = await request.json();
      if (!body.contentType) return error("VALIDATION_ERROR", "请提供 contentType");
      const result = await getPresignedUploadUrl(body.contentType, body.folder);
      return success(result);
    }

    // 直传模式：FormData 上传
    const formData = await request.formData();
    const file = formData.get("file") as File | null;
    if (!file) return error("VALIDATION_ERROR", "请选择文件");

    const buffer = Buffer.from(await file.arrayBuffer());
    const folder = (formData.get("folder") as string) || "uploads";
    const result = await uploadFile(buffer, file.type, folder);
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "上传失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost);
