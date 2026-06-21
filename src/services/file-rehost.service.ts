/**
 * file-rehost.service - 旧 CDN 文件收编到七牛（持久化）单一真相源
 *
 * 背景：迁移把 campus.contractSealUrl（校区公章）/ agreement.signatureUrl（合同签名）
 *   只指向旧 CDN（statics.beloveddrama.com，本乐自有但旧基建寿命未知）。本 service 把这些
 *   外链文件下载 → 上传自有七牛私有 Bucket → 回写 /api/file/{key}（与新上传出口一致），
 *   使其不再依赖旧系统存活。
 *
 * 永久生效设计：
 *   - 系统侧：admin 路由（migrate-campus-seals / rehost-agreement-signatures）复用本 service，
 *     单一真相源，杜绝两份逻辑漂移。
 *   - 迁移侧：重迁 SOP（docs/prod-remigration-and-dev-mirror-runbook §A4.5 / dev-rehearsal）
 *     固化「调容器内 re-host」步骤——因 prod 七牛凭据只在容器，re-host 必须容器内执行
 *     （本地 migrate-all 只有 dev 凭据，不能 re-host prod）。
 *
 * ⚠️ 课程图（course.picUrl 及课程相关图）暂不纳入（用户 2026-06-20 决定，见 plan_other_course_dual_account Part E）。
 *
 * 幂等：只扫 signatureUrl/contractSealUrl 仍为 http 外链的记录；已是 /api/file 的不处理，重跑只补残量。
 */
import crypto from "crypto";
import { prisma } from "@/lib/prisma";
import { uploadBufferToQiniu } from "@/lib/qiniu";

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

export type RehostStatus = "ok" | "reachable" | "fetch_failed" | "upload_failed";

export interface RehostItemResult {
  id: string;
  label: string; // campus.name 或 agreement.agreementNo（便于人读结果）
  oldUrl: string;
  newUrl?: string;
  status: RehostStatus;
  detail?: string;
}

export interface RehostSummary {
  kind: "seals" | "signatures";
  scanned: number;
  migrated: number;
  remaining: number;
  dryRun: boolean;
  results: RehostItemResult[];
}

/**
 * 收编单个外链文件：dryRun 仅 HEAD 探测可达性；否则下载 → 上传七牛 → 返回 /api/file url。
 * 不写库（写库由各扫描函数在 update 时做，保证 service 内 IO 与 DB 解耦）。
 */
async function rehostOne(
  oldUrl: string,
  keyPrefix: string,
  dryRun: boolean,
): Promise<{ status: RehostStatus; newUrl?: string; detail?: string }> {
  let fetchHref: string;
  try {
    // 旧 CDN 文件名可能含中文等非 ASCII（如 "020公章.png"），URL 序列化自动百分号编码
    fetchHref = new URL(oldUrl).href;
  } catch {
    return { status: "fetch_failed", detail: "URL 非法" };
  }

  if (dryRun) {
    try {
      const head = await fetch(fetchHref, { method: "HEAD" });
      return {
        status: head.ok ? "reachable" : "fetch_failed",
        detail: `HEAD ${head.status} ${head.headers.get("content-type") ?? ""}`.trim(),
      };
    } catch (e) {
      return { status: "fetch_failed", detail: e instanceof Error ? e.message : "HEAD 请求异常" };
    }
  }

  // 实际收编：下载 → 上传七牛
  let buffer: Buffer;
  let contentType: string | null;
  try {
    const res = await fetch(fetchHref);
    if (!res.ok) return { status: "fetch_failed", detail: `GET ${res.status}` };
    contentType = res.headers.get("content-type");
    buffer = Buffer.from(await res.arrayBuffer());
  } catch (e) {
    return { status: "fetch_failed", detail: e instanceof Error ? e.message : "下载异常" };
  }

  try {
    const ext = pickExt(oldUrl, contentType);
    const mime = contentType?.split(";")[0].trim() || "image/png";
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const hash = crypto.randomBytes(8).toString("hex");
    const key = `${keyPrefix}/${dateStr}/${hash}${ext}`;
    const { url: newUrl } = await uploadBufferToQiniu(buffer, key, mime);
    return { status: "ok", newUrl };
  } catch (e) {
    return { status: "upload_failed", detail: e instanceof Error ? e.message : "上传异常" };
  }
}

/**
 * 收编校区公章：扫 campus.contractSealUrl 的 http 外链 → 收编 → 回写。
 * 公章数量少（每校区 1 个），不分批。
 */
export async function rehostCampusSeals(opts: { dryRun?: boolean } = {}): Promise<RehostSummary> {
  const dryRun = opts.dryRun !== false; // 默认 true
  const campuses = await prisma.campus.findMany({
    where: { contractSealUrl: { startsWith: "http" } },
    select: { id: true, name: true, contractSealUrl: true },
    orderBy: { sort: "asc" },
  });

  const results: RehostItemResult[] = [];
  let migrated = 0;
  for (const c of campuses) {
    const oldUrl = c.contractSealUrl!;
    const r = await rehostOne(oldUrl, "system/seals", dryRun);
    if (r.status === "ok" && r.newUrl) {
      await prisma.campus.update({ where: { id: c.id }, data: { contractSealUrl: r.newUrl } });
      migrated++;
    }
    results.push({ id: c.id, label: c.name, oldUrl, newUrl: r.newUrl, status: r.status, detail: r.detail });
  }

  const remaining = await prisma.campus.count({ where: { contractSealUrl: { startsWith: "http" } } });
  return { kind: "seals", scanned: campuses.length, migrated, remaining, dryRun, results };
}

/**
 * 收编合同签名：扫 agreement.signatureUrl 的 http 外链 → 收编 → 回写。
 * 数量大（每合同 1 个），分批（limit）；幂等重跑直至 remaining=0。
 */
export async function rehostAgreementSignatures(
  opts: { dryRun?: boolean; limit?: number; orderNo?: string } = {},
): Promise<RehostSummary> {
  const dryRun = opts.dryRun !== false; // 默认 true
  const limit = Math.min(Math.max(Number(opts.limit) || 500, 1), 2000);
  const orderNo = opts.orderNo;

  const where = {
    signatureUrl: { startsWith: "http" },
    ...(orderNo ? { order: { no: orderNo } } : {}),
  } as const;

  const agreements = await prisma.agreement.findMany({
    where,
    select: { id: true, agreementNo: true, signatureUrl: true },
    take: limit,
  });

  const results: RehostItemResult[] = [];
  let migrated = 0;
  for (const ag of agreements) {
    const oldUrl = ag.signatureUrl!;
    const r = await rehostOne(oldUrl, "agreements/signatures", dryRun);
    if (r.status === "ok" && r.newUrl) {
      await prisma.agreement.update({ where: { id: ag.id }, data: { signatureUrl: r.newUrl } });
      migrated++;
    }
    results.push({ id: ag.id, label: ag.agreementNo, oldUrl, newUrl: r.newUrl, status: r.status, detail: r.detail });
  }

  const remaining = await prisma.agreement.count({ where });
  return { kind: "signatures", scanned: agreements.length, migrated, remaining, dryRun, results };
}
