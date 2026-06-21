#!/usr/bin/env node
/**
 * rehost-legacy-files.cjs — 旧 CDN 章/签名 → 七牛持久化（迁移流程自动化入口）
 *
 * 为什么是 .cjs（仿 prisma/seed-prod.cjs）：prod 七牛凭据只在 prod 容器内，本地 migrate-all 无；
 *   且 prod 容器是 standalone（无 tsx/TS 源）。故 re-host 必须【容器内 node 直跑】，用容器各自
 *   (dev/prod) 七牛凭据。本 CLI require runtime deps（@prisma/client + qiniu），读容器 env。
 *
 * 与 src/services/file-rehost.service.ts【行为一致】（双入口：service 给 admin UI 手动；本 CLI 给
 *   迁移流程自动化）。两份逻辑因 TS/CJS 跨边界 + 容器 standalone 限制并存（同 seed.ts / seed-prod.cjs）。
 *
 * 范围（用户决策 2026-06-20，见 plan_other_course_dual_account Part E）：
 *   ✅ campus.contractSealUrl（公章） + agreement.signatureUrl（合同签名）
 *   ⏸️ 不碰 course.picUrl（课程图，留旧 CDN）/ avatar（头像，暂不迁）—— 各自 TODO。
 *
 * 连接：DIRECT_URL（superuser，绕 RLS 扫全量跨校区 campus/agreement）。
 * 幂等：只扫仍为 http 外链的记录；回写 /api/file/{key} 后不再命中，重跑只补残量。
 *
 * 用法（容器内）：
 *   node /app/scripts/rehost-legacy-files.cjs            # 实际执行（下载→七牛→回写）
 *   node /app/scripts/rehost-legacy-files.cjs --dry-run  # 仅 HEAD 探测可达性，不下载不写库
 */
const crypto = require("crypto");
const qiniu = require("qiniu");
const { PrismaClient } = require("@prisma/client");

const DRY_RUN = process.argv.includes("--dry-run");
const CONCURRENCY = 4; // 旧 CDN statics.beloveddrama.com 高并发会限流（dry-run HEAD 实测 91/500），降并发 + GET 重试
const SIGN_BATCH = 500; // 签名分批（7959 条）

const AK = process.env.QINIU_ACCESS_KEY;
const SK = process.env.QINIU_SECRET_KEY;
const BUCKET = process.env.QINIU_BUCKET || "ems";
if (!AK || !SK) {
  console.error("❌ 缺七牛凭据 QINIU_ACCESS_KEY/SECRET_KEY（应在容器 env 内）");
  process.exit(1);
}
const DB_URL = process.env.DIRECT_URL || process.env.DATABASE_URL;
if (!DB_URL) {
  console.error("❌ 缺 DIRECT_URL/DATABASE_URL");
  process.exit(1);
}

const mac = new qiniu.auth.digest.Mac(AK, SK);
const qnConfig = new qiniu.conf.Config();
const prisma = new PrismaClient({ datasourceUrl: DB_URL });

const EXT_BY_MIME = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif" };
function pickExt(url, ct) {
  const fromMime = ct ? EXT_BY_MIME[String(ct).split(";")[0].trim().toLowerCase()] : null;
  if (fromMime) return fromMime;
  const m = url.match(/\.(png|jpe?g|webp|gif)$/i);
  return m ? `.${m[1].toLowerCase().replace("jpeg", "jpg")}` : ".png";
}
function dateStr() {
  return new Date().toISOString().slice(0, 10).replace(/-/g, "");
}

// 复刻 lib/qiniu.uploadBufferToQiniu（默认 Config 自动识别 region；回写 /api/file/{key}）
async function uploadBuffer(buffer, key, mime) {
  const putPolicy = new qiniu.rs.PutPolicy({ scope: `${BUCKET}:${key}`, expires: 600 });
  const token = putPolicy.uploadToken(mac);
  const formUploader = new qiniu.form_up.FormUploader(qnConfig);
  const putExtra = new qiniu.form_up.PutExtra();
  putExtra.mimeType = mime;
  const { data, resp } = await formUploader.put(token, key, buffer, putExtra);
  if (resp.statusCode !== 200) throw new Error(`七牛上传 HTTP ${resp.statusCode}: ${JSON.stringify(data).slice(0, 120)}`);
  return `/api/file/${key}`;
}

async function rehostOne(oldUrl, keyPrefix) {
  let href;
  try {
    href = new URL(oldUrl).href; // 旧 CDN 文件名可能含中文，URL 序列化自动百分号编码
  } catch {
    return { status: "fetch_failed", detail: "URL 非法" };
  }
  if (DRY_RUN) {
    try {
      const h = await fetch(href, { method: "HEAD" });
      return { status: h.ok ? "reachable" : "fetch_failed", detail: `HEAD ${h.status}` };
    } catch (e) {
      return { status: "fetch_failed", detail: e.message };
    }
  }
  // GET 下载加重试（应对旧 CDN 瞬时限流/抖动；指数退避）
  let buf, ct, lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(href);
      if (!r.ok) { lastErr = `GET ${r.status}`; await new Promise((s) => setTimeout(s, 400 * (attempt + 1))); continue; }
      ct = r.headers.get("content-type");
      buf = Buffer.from(await r.arrayBuffer());
      lastErr = null;
      break;
    } catch (e) {
      lastErr = e.message;
      await new Promise((s) => setTimeout(s, 400 * (attempt + 1)));
    }
  }
  if (lastErr || !buf) return { status: "fetch_failed", detail: lastErr || "空响应" };
  try {
    const key = `${keyPrefix}/${dateStr()}/${crypto.randomBytes(8).toString("hex")}${pickExt(oldUrl, ct)}`;
    const newUrl = await uploadBuffer(buf, key, (ct || "").split(";")[0].trim() || "image/png");
    return { status: "ok", newUrl };
  } catch (e) {
    return { status: "upload_failed", detail: e.message };
  }
}

// 限流并发 map
async function mapPool(items, fn, conc) {
  const ret = [];
  let i = 0;
  const workers = Array.from({ length: Math.min(conc, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      ret[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return ret;
}

async function rehostSeals() {
  const rows = await prisma.campus.findMany({
    where: { contractSealUrl: { startsWith: "http" } },
    select: { id: true, name: true, contractSealUrl: true },
    orderBy: { sort: "asc" },
  });
  console.log(`\n[公章] 待处理 ${rows.length}`);
  let ok = 0, fail = 0;
  const res = await mapPool(rows, async (c) => {
    const r = await rehostOne(c.contractSealUrl, "system/seals");
    if (r.status === "ok" && r.newUrl) {
      await prisma.campus.update({ where: { id: c.id }, data: { contractSealUrl: r.newUrl } });
      ok++;
    } else if (!DRY_RUN) {
      fail++;
      console.log(`  ✗ ${c.name}: ${r.status} ${r.detail || ""}`);
    }
    return r;
  }, CONCURRENCY);
  const reachable = res.filter((r) => r.status === "reachable").length;
  console.log(`[公章] ${DRY_RUN ? `可达 ${reachable}/${rows.length}` : `已收编 ${ok} / 失败 ${fail}`}`);
}

async function rehostSignatures() {
  let ok = 0, round = 0, prevRemaining = Infinity;
  for (;;) {
    const rows = await prisma.agreement.findMany({
      where: { signatureUrl: { startsWith: "http" } },
      select: { id: true, signatureUrl: true },
      take: SIGN_BATCH,
    });
    if (rows.length === 0) break;
    round++;
    const res = await mapPool(rows, async (a) => {
      const r = await rehostOne(a.signatureUrl, "agreements/signatures");
      if (r.status === "ok" && r.newUrl) {
        await prisma.agreement.update({ where: { id: a.id }, data: { signatureUrl: r.newUrl } });
        ok++;
      }
      return r;
    }, CONCURRENCY);
    if (DRY_RUN) {
      const reachable = res.filter((r) => r.status === "reachable").length;
      console.log(`[签名] dry-run 仅探测首批 ${rows.length}（可达 ${reachable}）`);
      break; // dry-run 不写库 → 下批仍同批，避免死循环
    }
    const remaining = await prisma.agreement.count({ where: { signatureUrl: { startsWith: "http" } } });
    console.log(`[签名] 批 ${round}: 累计成功 ${ok} / 剩余 ${remaining}`);
    // 防死循环：失败的下轮会被重新 take 重试（幂等）；若整轮无进展（持续限流/真失效）→ 停止
    if (remaining >= prevRemaining) {
      console.warn(`⚠️ [签名] 本轮无进展（剩余 ${remaining} 未减少）→ 停止。可稍后重跑补残量（幂等只扫 http 外链）。`);
      break;
    }
    prevRemaining = remaining;
  }
  const remaining = await prisma.agreement.count({ where: { signatureUrl: { startsWith: "http" } } });
  console.log(`[签名] ${DRY_RUN ? "（dry-run 未写库）" : `完成：成功收编 ${ok}`} / 剩余 http 外链 ${remaining}`);
}

(async () => {
  console.log(`===== rehost-legacy-files ${DRY_RUN ? "(DRY-RUN)" : "(APPLY)"} bucket=${BUCKET} =====`);
  await rehostSeals();
  await rehostSignatures();
  await prisma.$disconnect();
  console.log(`\n✅ 完成（章 + 签名；课程图/头像不动，见 plan Part E TODO）`);
})().catch((e) => {
  console.error("❌ rehost 失败:", e);
  process.exit(1);
});
