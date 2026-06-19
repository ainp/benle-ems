import { NextRequest } from "next/server";
import crypto from "crypto";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";
import { uploadBufferToQiniu } from "@/lib/qiniu";

/**
 * POST /api/admin/rehost-agreement-signatures
 *
 * 把迁移合同的家长手写签名图从旧系统 CDN（statics.beloveddrama.com 等外部 http URL）
 * 收编到自有七牛私有 Bucket，signatureUrl 改为 `/api/file/{key}`（与新上传出口一致）。
 *
 * 背景：06x 回填先把 signatureUrl 指向旧 CDN（活着但旧基建寿命未知）。本接口持久化签名，
 *   使按需 PDF 生成不再依赖旧系统存活。校方盖章已由 migrate-campus-seals 收编，校方代表签名
 *   复用度高故不收编（按需 fetch）。
 *
 * 入参（body）：
 *  - { dryRun?: boolean = true }     默认 dry-run 仅探测候选（HEAD 可达性），不下载不写库
 *  - { limit?: number = 500 }        单次处理上限（幂等分批：处理后 signatureUrl 变 /api/file 不再命中）
 *  - { orderNo?: string }            可选，仅处理该订单号的合同（验证/定向用）
 *
 * 幂等：只扫 signatureUrl 仍为 http 外链的记录；重跑只处理剩余外链。仅 super_admin 可调。
 */
async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    if (!isSuperAdmin(ctx.roles)) {
      return error("FORBIDDEN", "仅 super_admin 可调用", 403);
    }
    const body = await request.json().catch(() => ({}));
    const dryRun = body?.dryRun !== false; // 默认 true
    const limit = Math.min(Math.max(Number(body?.limit) || 500, 1), 2000);
    const orderNo: string | undefined = typeof body?.orderNo === "string" ? body.orderNo : undefined;

    const agreements = await prisma.agreement.findMany({
      where: {
        signatureUrl: { startsWith: "http" },
        ...(orderNo ? { order: { no: orderNo } } : {}),
      },
      select: { id: true, agreementNo: true, signatureUrl: true },
      take: limit,
    });

    type Item = { id: string; agreementNo: string; oldUrl: string; newUrl?: string; status: string; detail?: string };
    const results: Item[] = [];
    let migrated = 0;
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");

    for (const ag of agreements) {
      const oldUrl = ag.signatureUrl!;
      let fetchHref: string;
      try {
        fetchHref = new URL(oldUrl).href;
      } catch {
        results.push({ id: ag.id, agreementNo: ag.agreementNo, oldUrl, status: "fetch_failed", detail: "URL 非法" });
        continue;
      }

      if (dryRun) {
        try {
          const head = await fetch(fetchHref, { method: "HEAD" });
          results.push({
            id: ag.id, agreementNo: ag.agreementNo, oldUrl,
            status: head.ok ? "reachable" : "fetch_failed",
            detail: `HEAD ${head.status} ${head.headers.get("content-type") ?? ""}`.trim(),
          });
        } catch (e) {
          results.push({ id: ag.id, agreementNo: ag.agreementNo, oldUrl, status: "fetch_failed", detail: e instanceof Error ? e.message : "HEAD 异常" });
        }
        continue;
      }

      // 实际收编：下载 → 上传七牛 → 更新
      let buffer: Buffer;
      let contentType: string | null;
      try {
        const res = await fetch(fetchHref);
        if (!res.ok) {
          results.push({ id: ag.id, agreementNo: ag.agreementNo, oldUrl, status: "fetch_failed", detail: `GET ${res.status}` });
          continue;
        }
        contentType = res.headers.get("content-type");
        buffer = Buffer.from(await res.arrayBuffer());
      } catch (e) {
        results.push({ id: ag.id, agreementNo: ag.agreementNo, oldUrl, status: "fetch_failed", detail: e instanceof Error ? e.message : "下载异常" });
        continue;
      }

      try {
        const mime = contentType?.split(";")[0].trim() || "image/png";
        const ext = mime === "image/jpeg" ? ".jpg" : mime === "image/webp" ? ".webp" : ".png";
        const hash = crypto.randomBytes(8).toString("hex");
        const key = `agreements/signatures/${dateStr}/${hash}${ext}`;
        const { url: newUrl } = await uploadBufferToQiniu(buffer, key, mime);
        await prisma.agreement.update({ where: { id: ag.id }, data: { signatureUrl: newUrl } });
        migrated++;
        results.push({ id: ag.id, agreementNo: ag.agreementNo, oldUrl, newUrl, status: "ok" });
      } catch (e) {
        results.push({ id: ag.id, agreementNo: ag.agreementNo, oldUrl, status: "upload_failed", detail: e instanceof Error ? e.message : "上传异常" });
      }
    }

    // remaining：本次未处理完的外链残量（供调用方判断是否继续分批）
    const remaining = await prisma.agreement.count({
      where: { signatureUrl: { startsWith: "http" }, ...(orderNo ? { order: { no: orderNo } } : {}) },
    });
    return success({ scanned: agreements.length, migrated, remaining, dryRun });
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "re-host 失败", 500);
  }
}

export const POST = withAuth(handlePost);
