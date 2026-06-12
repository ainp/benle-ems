import { NextRequest } from "next/server";
import crypto from "crypto";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";
import { uploadBufferToQiniu } from "@/lib/qiniu";

/**
 * POST /api/admin/migrate-campus-seals
 *
 * 一次性数据迁移：把校区合同章从旧系统 CDN（statics.beloveddrama.com 等外部 http URL）
 * 收编到自有七牛私有 Bucket，contractSealUrl 改为 `/api/file/{key}`（与新上传出口一致）。
 *
 * 背景：CSP img-src 不含旧域名导致编辑弹窗裂图；旧系统退役后外链会彻底失效。
 *
 * 入参（body）：
 *  - { dryRun?: boolean = true }   默认 dry-run 仅探测候选（HEAD 可达性），不下载不写库
 *  - dryRun=false 时实际 下载 → 上传七牛 system/seals → 更新 contractSealUrl
 *
 * 出参：
 *  - { scanned, results: [{ id, name, oldUrl, newUrl?, status, detail? }], migrated, dryRun }
 *
 * 幂等：已是 /api/file/ 前缀的记录不在扫描范围；重跑只处理仍为外链的记录。
 * 仅 super_admin 可调（一次性脚本，避免误触）
 */

const EXT_BY_MIME: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
};

function pickExt(oldUrl: string, contentType: string | null): string {
  const fromMime = contentType ? EXT_BY_MIME[contentType.split(";")[0].trim().toLowerCase()] : undefined;
  if (fromMime) return fromMime;
  const m = oldUrl.match(/\.(png|jpe?g|webp|gif)$/i);
  return m ? `.${m[1].toLowerCase().replace("jpeg", "jpg")}` : ".png";
}

async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    if (!isSuperAdmin(ctx.roles)) {
      return error("FORBIDDEN", "仅 super_admin 可调用迁移", 403);
    }
    const body = await request.json().catch(() => ({}));
    const dryRun = body?.dryRun !== false; // 默认 true

    const campuses = await prisma.campus.findMany({
      where: { contractSealUrl: { startsWith: "http" } },
      select: { id: true, name: true, contractSealUrl: true },
      orderBy: { sort: "asc" },
    });

    type Item = {
      id: string;
      name: string;
      oldUrl: string;
      newUrl?: string;
      status: "ok" | "reachable" | "fetch_failed" | "upload_failed";
      detail?: string;
    };
    const results: Item[] = [];
    let migrated = 0;

    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");

    for (const campus of campuses) {
      const oldUrl = campus.contractSealUrl!;
      // 旧 CDN 文件名含中文等非 ASCII 字符（如 "020公章.png"），URL 对象序列化时自动百分号编码
      let fetchHref: string;
      try {
        fetchHref = new URL(oldUrl).href;
      } catch {
        results.push({ id: campus.id, name: campus.name, oldUrl, status: "fetch_failed", detail: "URL 非法" });
        continue;
      }

      if (dryRun) {
        try {
          const head = await fetch(fetchHref, { method: "HEAD" });
          results.push({
            id: campus.id, name: campus.name, oldUrl,
            status: head.ok ? "reachable" : "fetch_failed",
            detail: `HEAD ${head.status} ${head.headers.get("content-type") ?? ""}`.trim(),
          });
        } catch (e) {
          results.push({
            id: campus.id, name: campus.name, oldUrl,
            status: "fetch_failed",
            detail: e instanceof Error ? e.message : "HEAD 请求异常",
          });
        }
        continue;
      }

      // 实际迁移：下载 → 上传 → 更新
      let buffer: Buffer;
      let contentType: string | null;
      try {
        const res = await fetch(fetchHref);
        if (!res.ok) {
          results.push({ id: campus.id, name: campus.name, oldUrl, status: "fetch_failed", detail: `GET ${res.status}` });
          continue;
        }
        contentType = res.headers.get("content-type");
        buffer = Buffer.from(await res.arrayBuffer());
      } catch (e) {
        results.push({
          id: campus.id, name: campus.name, oldUrl,
          status: "fetch_failed",
          detail: e instanceof Error ? e.message : "下载异常",
        });
        continue;
      }

      try {
        const ext = pickExt(oldUrl, contentType);
        const hash = crypto.randomBytes(8).toString("hex");
        const key = `system/seals/${dateStr}/${hash}${ext}`;
        const mime = contentType?.split(";")[0].trim() || "image/png";
        const { url: newUrl } = await uploadBufferToQiniu(buffer, key, mime);

        await prisma.campus.update({
          where: { id: campus.id },
          data: { contractSealUrl: newUrl },
        });
        migrated++;
        results.push({ id: campus.id, name: campus.name, oldUrl, newUrl, status: "ok" });
      } catch (e) {
        results.push({
          id: campus.id, name: campus.name, oldUrl,
          status: "upload_failed",
          detail: e instanceof Error ? e.message : "上传异常",
        });
      }
    }

    return success({ scanned: campuses.length, results, migrated, dryRun });
  } catch (e) {
    const message = e instanceof Error ? e.message : "迁移失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost);
