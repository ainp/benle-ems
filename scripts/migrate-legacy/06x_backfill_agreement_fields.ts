/**
 * 06x_backfill_agreement_fields — 迁移合同「瘦数据」定向回填（修存量）
 *
 * 背景：05_orders 历史 bug（对 mysql2 已解析的 JSON 对象再 `JSON.parse` → 抛错被吞）导致
 *   全库 agreements 的 formDataJson=NULL + 结构化快照列（学生/家长/课程/金额/签名/期）从未提取，
 *   订单详情合同卡退化（第1份×N、课程名空、¥0.00）。05 脚本已修（未来重迁正确），
 *   本脚本负责**修存量**：连旧库按 agreementNo 重取 form_data → 回填结构化列 + formDataJson +
 *   派生 orderItemPeriodId + signatureUrl（先指旧 CDN buyer_sign；持久化 re-host 到七牛由
 *   admin API /api/admin/rehost-agreement-signatures 负责，env/region 在 app 容器内才齐全）。
 *
 * 幂等：只回填 courseName IS NULL 的瘦合同；signatureUrl 已是 /api/file（已 re-host）则保留不覆盖。
 *   dry-run 默认 + --apply 写。--prod 自动 pg_dump 门禁。
 *
 *   npx tsx scripts/migrate-legacy/06x_backfill_agreement_fields.ts                 # dry-run + dev
 *   npx tsx scripts/migrate-legacy/06x_backfill_agreement_fields.ts --apply         # 写 dev
 *   npx tsx scripts/migrate-legacy/06x_backfill_agreement_fields.ts --prod --apply  # 写 prod
 */
import { parseEtlOptions, banner, getPrisma, getLegacyConn, ensureProdBackup } from "./lib/etl";
import {
  mapFormDataToAgreementFields,
  parseLegacyAgreementFormData,
} from "../../src/lib/agreement-form-data";
import type { Prisma } from "@prisma/client";

async function main() {
  const opts = parseEtlOptions("06x_backfill_agreement_fields", { boolFlags: ["--force"] });
  banner(opts);
  ensureProdBackup(opts);
  const prisma = getPrisma(opts);
  const legacy = await getLegacyConn();

  // 1. 待回填集：默认仅 courseName IS NULL（增量幂等）；--force 全量重刷（映射逻辑变更后覆盖已回填）
  const force = process.argv.includes("--force");
  const targets = await prisma.agreement.findMany({
    where: force ? {} : { courseName: null },
    select: { id: true, agreementNo: true, orderItemId: true, signatureUrl: true },
  });
  console.log(`\n待回填合同（${force ? "--force 全量" : "courseName IS NULL"}）：${targets.length}`);
  if (targets.length === 0) {
    console.log("✅ 无待回填，结束");
    await legacy.end();
    return;
  }

  // 2. 旧库按 agreement_no 分批取 form_data
  const fdByNo = new Map<string, unknown>();
  const noList = targets.map((t) => t.agreementNo);
  const CHUNK = 500;
  for (let i = 0; i < noList.length; i += CHUNK) {
    const chunk = noList.slice(i, i + CHUNK);
    const placeholders = chunk.map(() => "?").join(",");
    const [rows] = await legacy.query<Array<{ agreement_no: string; form_data: unknown }>>(
      `SELECT agreement_no, form_data FROM trade_order_agreement
        WHERE deleted=0 AND tenant_id=1 AND agreement_no IN (${placeholders})`,
      chunk,
    );
    for (const r of rows) fdByNo.set(String(r.agreement_no), r.form_data);
  }

  // 3a. 批量派生 orderItemId → 期id（seqNo 最小）：1 次 IN 查询替代逐条 findFirst
  //     （prod 经 SSH 隧道时，12610 次往返 → 几次批量，关键性能/稳定性优化）
  const orderItemIds = [...new Set(targets.map((t) => t.orderItemId).filter((x): x is string => !!x))];
  const periodByItem = new Map<string, string>();
  const PCHUNK = 1000;
  for (let i = 0; i < orderItemIds.length; i += PCHUNK) {
    const slice = orderItemIds.slice(i, i + PCHUNK);
    const periods = await prisma.orderItemPeriod.findMany({
      where: { orderItemId: { in: slice } },
      select: { id: true, orderItemId: true },
      orderBy: { seqNo: "asc" }, // 同 orderItemId 首个命中即最小 seqNo
    });
    for (const p of periods) if (!periodByItem.has(p.orderItemId)) periodByItem.set(p.orderItemId, p.id);
  }

  // 3b. 组装回填（派生 orderItemPeriodId + signatureUrl）
  const updates: Array<{ id: string; data: Prisma.AgreementUncheckedUpdateInput }> = [];
  let noFormData = 0, withPeriod = 0, withSign = 0;
  const samples: string[] = [];
  for (const t of targets) {
    const fd = parseLegacyAgreementFormData(fdByNo.get(t.agreementNo));
    if (!fd) { noFormData++; continue; }
    const mapped = mapFormDataToAgreementFields(fd);

    // 一期一合同：合同 → 其订单项的期（seqNo 最小，批量预查）；商品/虚拟项无期 → null
    const orderItemPeriodId = t.orderItemId ? periodByItem.get(t.orderItemId) ?? null : null;
    if (orderItemPeriodId) withPeriod++;

    // signatureUrl：已 re-host(/api/file)则保留；否则指向旧 CDN buyer_sign
    const buyerSign = typeof fd.buyer_sign === "string" && fd.buyer_sign ? fd.buyer_sign : null;
    const signatureUrl = t.signatureUrl?.startsWith("/api/file/") ? t.signatureUrl : buyerSign;
    if (signatureUrl) withSign++;

    updates.push({
      id: t.id,
      data: {
        ...mapped,
        orderItemPeriodId,
        signatureUrl,
        formDataJson: fd as Prisma.InputJsonValue,
      },
    });
    if (samples.length < 5) {
      samples.push(
        `${t.agreementNo}｜${mapped.courseName}｜${mapped.totalPeriod}课时｜实付¥${((mapped.totalAmount ?? 0) / 100).toFixed(2)}｜签名${signatureUrl ? "有" : "无"}｜期${orderItemPeriodId ? "✓" : "✗"}`,
      );
    }
  }
  console.log(`\n将回填 ${updates.length}｜无 form_data ${noFormData}｜派生到期 ${withPeriod}｜含签名 ${withSign}`);
  console.log("样本：");
  samples.forEach((s) => console.log("  " + s));

  if (!opts.apply) {
    console.log("\n🟢 DRY-RUN：不写库");
    await legacy.end();
    return;
  }

  // 4. 分批写（每批小事务，抗隧道延迟）
  const WBATCH = 200;
  let done = 0;
  for (let i = 0; i < updates.length; i += WBATCH) {
    const batch = updates.slice(i, i + WBATCH);
    await prisma.$transaction(
      batch.map((u) => prisma.agreement.update({ where: { id: u.id }, data: u.data })),
    );
    done += batch.length;
    console.log(`  已写 ${done}/${updates.length}`);
  }
  await legacy.end();
  console.log("\n✅ 回填完成");
}

main().catch((e) => {
  console.error("ERR", e);
  process.exit(1);
});
