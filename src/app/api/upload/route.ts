import { NextRequest } from "next/server";
import { uploadFile } from "@/services/upload.service";
import { success, error } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";

/** POST /api/upload — 服务端中转上传（合同签名等场景，常规文件请用 /api/upload/token 直传） */
async function handlePost(request: NextRequest, _ctx: AuthContext) {
  try {
    const formData = await request.formData();
    const file = formData.get("file") as File | null;
    if (!file) return error("VALIDATION_ERROR", "请选择文件");

    const buffer = Buffer.from(await file.arrayBuffer());
    const folder = (formData.get("folder") as string) || "system/uploads";
    const result = await uploadFile(buffer, file.type, folder);
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "上传失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost);
