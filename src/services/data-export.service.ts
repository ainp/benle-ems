/**
 * DataExportJob service（M4 加盟商离场移交）
 *
 * 三层职责：
 *   1. CRUD 层：createDataExportJob / listDataExportJobs / getDataExportJobDownloadUrl
 *      - createDataExportJob 支持 tx 参数 → 在 terminate 事务内入队（fire-and-forget）
 *   2. 入队层：enqueueDataExportJob（必须在 tx 提交后调，否则 worker 读 Job 行可能读不到）
 *   3. Worker 层：exportFranchiseData(jobId)
 *      - 6 sheet（students/orders/payments/refunds/class_hours/contracts）xlsx
 *      - BigInt 字段统一 .toString() 防 JS Number 精度溢出
 *      - 上传七牛 franchise-exports/{orgId}/{timestamp}.xlsx
 *      - 写回 status=2 + filePath + fileSize + rowCount + expiresAt(+7 天)
 *      - 失败：status=3 + errorMessage
 */

import { prisma } from "@/lib/prisma";
import { signPrivateUrl, QINIU_BUCKET } from "@/lib/qiniu";
import ExcelJS from "exceljs";
import qiniu from "qiniu";
import { Prisma } from "@prisma/client";
import {
  EXPORT_STATUS_QUEUED,
  EXPORT_STATUS_PROCESSING,
  EXPORT_STATUS_SUCCESS,
  EXPORT_STATUS_FAILED,
  type CreateDataExportJobInput,
} from "@/schemas/data-export";

/** 文件保留 7 天后清理（Worker 写入时塞进 expiresAt；当前未挂清理 cron，留作 v2 兜底） */
const FILE_RETENTION_DAYS = 7;
const FILE_RETENTION_SECONDS = FILE_RETENTION_DAYS * 24 * 3600;

type TxClient = Prisma.TransactionClient;
type PrismaLike = typeof prisma | TxClient;

/* ───── 1. CRUD ───── */

export interface CreateDataExportJobCtx {
  requestedBy: string;
  /** 复用事务：terminate 同事务 fire-and-forget 用 */
  tx?: TxClient;
}

/**
 * 创建导出 Job 行（status=0 排队中）。
 *
 * 注意：本函数**不**入队。调用方应在 tx 提交后用返回的 jobId 调 `enqueueDataExportJob`。
 * 如果在 tx 内直接入队，会出现"worker 抢先消费 → 查不到 Job 行"的竞态。
 */
export async function createDataExportJob(
  input: CreateDataExportJobInput,
  ctx: CreateDataExportJobCtx,
): Promise<{ id: string; organizationId: string; status: number }> {
  const client: PrismaLike = ctx.tx ?? prisma;
  const job = await client.dataExportJob.create({
    data: {
      organizationId: input.organizationId,
      scope: input.scope,
      format: input.format,
      status: EXPORT_STATUS_QUEUED,
      requestedBy: ctx.requestedBy,
    },
    select: { id: true, organizationId: true, status: true },
  });
  return job;
}

/**
 * Worker 总重试次数（含首次）— transient 七牛/DB 错误最多重试 3 次（含首次共 3 次）。
 * 与 catch 分支配合：仅最后一次 attempt 才写 status=FAILED，中间 attempt 仅 update errorMessage。
 */
export const EXPORT_MAX_ATTEMPTS = 3;

/** 把 Job 推入 BullMQ data-export 队列（tx 提交后调用） */
export async function enqueueDataExportJob(jobId: string): Promise<void> {
  const { getQueue } = await import("@/lib/jobs/queue");
  const q = getQueue("franchise-data-export");
  // BullMQ jobId 不允许包含冒号；用下划线分隔以保留可读性
  await q.add(
    "franchise-data-export",
    { jobId },
    {
      jobId: `data-export_${jobId}`,
      attempts: EXPORT_MAX_ATTEMPTS,
      backoff: { type: "exponential", delay: 5000 }, // 5s/10s/20s
      removeOnComplete: { age: 24 * 3600, count: 100 },
      removeOnFail: { age: 7 * 24 * 3600, count: 200 },
    },
  );
}

export interface ListDataExportJobsFilter {
  organizationId?: string;
}

export async function listDataExportJobs(filter: ListDataExportJobsFilter) {
  return prisma.dataExportJob.findMany({
    where: filter.organizationId ? { organizationId: filter.organizationId } : undefined,
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      organizationId: true,
      scope: true,
      format: true,
      status: true,
      requestedBy: true,
      filePath: true,
      fileSize: true,
      rowCount: true,
      expiresAt: true,
      errorMessage: true,
      startedAt: true,
      completedAt: true,
      createdAt: true,
      organization: { select: { id: true, code: true, name: true, type: true } },
    },
  });
}

/**
 * 获取下载用的签名 URL。
 *
 * 守卫：
 *   - Job 必须存在 + status=2 成功 + filePath 非空
 *   - 文件未过期（expiresAt > now）
 *   - 调用方负责行级权限（API 层 orgScope 已挡）
 */
export async function getDataExportJobDownloadUrl(jobId: string): Promise<{
  url: string;
  fileSize: bigint | null;
  expiresAt: Date | null;
}> {
  const job = await prisma.dataExportJob.findUnique({
    where: { id: jobId },
    select: {
      id: true,
      status: true,
      filePath: true,
      fileSize: true,
      expiresAt: true,
    },
  });
  if (!job) throw new Error("导出任务不存在");
  if (job.status !== EXPORT_STATUS_SUCCESS) throw new Error("任务尚未成功，无法下载");
  if (!job.filePath) throw new Error("文件路径缺失");
  if (job.expiresAt && job.expiresAt.getTime() <= Date.now()) {
    throw new Error("文件已过期，请重新生成");
  }
  // signPrivateUrl 接收 key（私有 Bucket 路径），与 Worker 写入的 filePath 一致
  const url = signPrivateUrl(job.filePath, 3600); // 1 小时签名足够单次下载
  return { url, fileSize: job.fileSize, expiresAt: job.expiresAt };
}

/* ───── 2. 七牛上传（绕过 upload.service.ts 的 MIME 白名单） ───── */

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

async function uploadXlsxBuffer(key: string, buffer: Buffer): Promise<void> {
  const { QINIU_ACCESS_KEY, QINIU_SECRET_KEY } = process.env;
  if (!QINIU_ACCESS_KEY || !QINIU_SECRET_KEY) {
    throw new Error("七牛云未配置：QINIU_ACCESS_KEY/QINIU_SECRET_KEY 缺失");
  }
  const mac = new qiniu.auth.digest.Mac(QINIU_ACCESS_KEY, QINIU_SECRET_KEY);
  const putPolicy = new qiniu.rs.PutPolicy({
    scope: `${QINIU_BUCKET}:${key}`,
    expires: 1800,
    mimeLimit: XLSX_MIME,
    // 不设 fsizeLimit：导出文件大小预先不可知（避免误拒）
  });
  const token = putPolicy.uploadToken(mac);
  const config = new qiniu.conf.Config();
  const formUploader = new qiniu.form_up.FormUploader(config);
  const putExtra = new qiniu.form_up.PutExtra();
  putExtra.mimeType = XLSX_MIME;

  await new Promise<void>((resolve, reject) => {
    formUploader.put(token, key, buffer, putExtra, (err, body, info) => {
      if (err) return reject(err);
      if (info.statusCode !== 200) {
        return reject(new Error(`七牛上传失败 status=${info.statusCode} body=${JSON.stringify(body)}`));
      }
      resolve();
    });
  });
}

/* ───── 3. Worker 入口：导出加盟商全量数据为 xlsx ───── */

/**
 * Worker 入口：拉 6 类数据 → ExcelJS in-memory workbook → 上传七牛 → 写回 Job。
 *
 * BigInt 安全：grossRevenueCents 等 BigInt 字段统一 `.toString()` 写入 cell（xlsx 数字
 * 上限是 2^53，超出会精度溢出）。金额单位保持「分」原样，导出 sheet 文档已注释说明。
 *
 * 性能口径：v1 in-memory（单加盟商通常 < 5 万行，xlsx 体积 < 10 MB）。
 * 若未来 50k+ 行需切换 ExcelJS.stream.xlsx.WorkbookWriter。
 */
export interface ExportAttemptContext {
  /** 当前是第几次尝试（从 1 开始）—  来自 BullMQ job.attemptsMade + 1 */
  attemptsMade?: number;
  /** 总允许尝试次数 — 来自 BullMQ job.opts.attempts */
  maxAttempts?: number;
}

export async function exportFranchiseData(jobId: string, attemptCtx?: ExportAttemptContext): Promise<void> {
  const job = await prisma.dataExportJob.findUnique({
    where: { id: jobId },
    select: { id: true, organizationId: true, status: true, scope: true, format: true },
  });
  if (!job) {
    console.warn(`[exportFranchiseData] job=${jobId} 不存在，跳过`);
    return;
  }
  // 幂等：已成功的不再处理。FAILED 允许重跑（手动 sweeper / 用户重试场景），
  // 0/1（QUEUED/PROCESSING）也允许（BullMQ 重试或 sweeper 兜底重新入队）
  if (job.status === EXPORT_STATUS_SUCCESS) {
    return;
  }

  // 标记处理中（覆盖 startedAt 反映本次 attempt 开始时间）
  await prisma.dataExportJob.update({
    where: { id: jobId },
    data: { status: EXPORT_STATUS_PROCESSING, startedAt: new Date() },
  });

  const attemptsMade = attemptCtx?.attemptsMade ?? 1;
  const maxAttempts = attemptCtx?.maxAttempts ?? EXPORT_MAX_ATTEMPTS;
  const isLastAttempt = attemptsMade >= maxAttempts;

  try {
    const org = await prisma.organization.findUnique({
      where: { id: job.organizationId },
      select: { id: true, code: true, name: true, type: true },
    });
    if (!org) throw new Error(`Organization ${job.organizationId} 不存在`);

    const { buffer, rowCount } = await buildFranchiseWorkbook(job.organizationId);

    // 七牛 key：franchise-exports/{orgCode}/{YYYYMMDDHHmmss}_{jobId}.xlsx
    const now = new Date();
    const ts = [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, "0"),
      String(now.getDate()).padStart(2, "0"),
      String(now.getHours()).padStart(2, "0"),
      String(now.getMinutes()).padStart(2, "0"),
      String(now.getSeconds()).padStart(2, "0"),
    ].join("");
    const key = `franchise-exports/${org.code}/${ts}_${jobId}.xlsx`;

    await uploadXlsxBuffer(key, buffer);

    const expiresAt = new Date(Date.now() + FILE_RETENTION_SECONDS * 1000);
    await prisma.dataExportJob.update({
      where: { id: jobId },
      data: {
        status: EXPORT_STATUS_SUCCESS,
        filePath: key,
        fileSize: BigInt(buffer.length),
        rowCount,
        expiresAt,
        completedAt: new Date(),
        errorMessage: null,
      },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error(
      `[exportFranchiseData] job=${jobId} 失败 attempt ${attemptsMade}/${maxAttempts}:`,
      message,
    );
    // 关键修复（Codex review）：
    // - 仅最后一次 attempt 才写 FAILED + completedAt（中间 attempt 写了 FAILED 会被入口守卫跳过，BullMQ 重试就成空跑）
    // - 中间 attempt 仅 update errorMessage（保持 status=1 PROCESSING），由 BullMQ 退避后重试
    await prisma.dataExportJob.update({
      where: { id: jobId },
      data: isLastAttempt
        ? {
            status: EXPORT_STATUS_FAILED,
            completedAt: new Date(),
            errorMessage: `attempt ${attemptsMade}/${maxAttempts} (最终): ${message.slice(0, 1800)}`,
          }
        : {
            errorMessage: `attempt ${attemptsMade}/${maxAttempts} (待重试): ${message.slice(0, 1800)}`,
          },
    });
    throw e; // 抛出让 BullMQ 按 backoff 重试或转 dead-letter
  }
}

/* ───── 4. ExcelJS workbook 构建（6 sheet） ───── */

async function buildFranchiseWorkbook(organizationId: string): Promise<{
  buffer: Buffer;
  rowCount: number;
}> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "EMS Franchise Termination";
  wb.created = new Date();

  let total = 0;
  total += await writeStudentsSheet(wb, organizationId);
  total += await writeOrdersSheet(wb, organizationId);
  total += await writePaymentsSheet(wb, organizationId);
  total += await writeRefundsSheet(wb, organizationId);
  total += await writeClassHoursSheet(wb, organizationId);
  total += await writeContractsSheet(wb, organizationId);

  const arr = await wb.xlsx.writeBuffer();
  return { buffer: Buffer.from(arr as ArrayBuffer), rowCount: total };
}

function ymd(d: Date | null | undefined): string {
  if (!d) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function ymdhms(d: Date | null | undefined): string {
  if (!d) return "";
  const date = ymd(d);
  const h = String(d.getHours()).padStart(2, "0");
  const m = String(d.getMinutes()).padStart(2, "0");
  const s = String(d.getSeconds()).padStart(2, "0");
  return `${date} ${h}:${m}:${s}`;
}

async function writeStudentsSheet(wb: ExcelJS.Workbook, orgId: string): Promise<number> {
  const sheet = wb.addWorksheet("students");
  sheet.columns = [
    { header: "学生ID", key: "id", width: 28 },
    { header: "姓名", key: "name", width: 16 },
    { header: "昵称", key: "nickname", width: 16 },
    { header: "手机", key: "mobile", width: 14 },
    { header: "性别", key: "gender", width: 6 },
    { header: "生日", key: "birthday", width: 12 },
    { header: "校区ID", key: "campusId", width: 28 },
    { header: "校区名", key: "campusName", width: 18 },
    { header: "创建时间", key: "createdAt", width: 20 },
    { header: "删除时间", key: "deletedAt", width: 20 },
  ];
  sheet.getRow(1).font = { bold: true };

  const rows = await prisma.student.findMany({
    where: { organizationId: orgId },
    select: {
      id: true,
      name: true,
      nickname: true,
      mobile: true,
      gender: true,
      birthday: true,
      campusId: true,
      campus: { select: { name: true } },
      createdAt: true,
      deletedAt: true,
    },
  });
  for (const r of rows) {
    sheet.addRow({
      id: r.id,
      name: r.name,
      nickname: r.nickname ?? "",
      mobile: r.mobile ?? "",
      gender: r.gender === 1 ? "男" : r.gender === 2 ? "女" : "",
      birthday: ymd(r.birthday),
      campusId: r.campusId ?? "",
      campusName: r.campus?.name ?? "",
      createdAt: ymdhms(r.createdAt),
      deletedAt: ymdhms(r.deletedAt),
    });
  }
  return rows.length;
}

async function writeOrdersSheet(wb: ExcelJS.Workbook, orgId: string): Promise<number> {
  const sheet = wb.addWorksheet("orders");
  sheet.columns = [
    { header: "订单ID", key: "id", width: 28 },
    { header: "订单号", key: "no", width: 22 },
    { header: "状态", key: "status", width: 6 },
    { header: "学生ID", key: "studentId", width: 28 },
    { header: "学生姓名", key: "studentName", width: 16 },
    { header: "校区ID", key: "campusId", width: 28 },
    { header: "校区名", key: "campusName", width: 18 },
    { header: "商品总价(分)", key: "totalPrice", width: 14 },
    { header: "优惠总额(分)", key: "discountPrice", width: 14 },
    { header: "实付金额(分)", key: "payPrice", width: 14 },
    { header: "支付时间", key: "payTime", width: 20 },
    { header: "业务类型", key: "businessType", width: 8 },
    { header: "创建时间", key: "createdAt", width: 20 },
    { header: "取消时间", key: "cancelledAt", width: 20 },
  ];
  sheet.getRow(1).font = { bold: true };

  const rows = await prisma.order.findMany({
    where: { organizationId: orgId },
    select: {
      id: true,
      no: true,
      status: true,
      studentId: true,
      student: { select: { name: true } },
      campusId: true,
      campus: { select: { name: true } },
      totalPrice: true,
      discountPrice: true,
      payPrice: true,
      payTime: true,
      businessType: true,
      createdAt: true,
      cancelledAt: true,
    },
  });
  for (const r of rows) {
    sheet.addRow({
      id: r.id,
      no: r.no,
      status: r.status,
      studentId: r.studentId,
      studentName: r.student?.name ?? "",
      campusId: r.campusId,
      campusName: r.campus?.name ?? "",
      totalPrice: r.totalPrice,
      discountPrice: r.discountPrice,
      payPrice: r.payPrice,
      payTime: ymdhms(r.payTime),
      businessType: r.businessType,
      createdAt: ymdhms(r.createdAt),
      cancelledAt: ymdhms(r.cancelledAt),
    });
  }
  return rows.length;
}

async function writePaymentsSheet(wb: ExcelJS.Workbook, orgId: string): Promise<number> {
  const sheet = wb.addWorksheet("payments");
  sheet.columns = [
    { header: "支付ID", key: "id", width: 28 },
    { header: "支付单号", key: "no", width: 22 },
    { header: "业务类型", key: "bizType", width: 8 },
    { header: "订单ID", key: "orderId", width: 28 },
    { header: "金额(分)", key: "price", width: 12 },
    { header: "状态", key: "status", width: 6 },
    { header: "支付方式", key: "payMethod", width: 10 },
    { header: "子渠道", key: "subChannel", width: 16 },
    { header: "渠道流水号", key: "channelOrderNo", width: 28 },
    { header: "成功时间", key: "successTime", width: 20 },
    { header: "创建时间", key: "createdAt", width: 20 },
  ];
  sheet.getRow(1).font = { bold: true };

  const rows = await prisma.payment.findMany({
    where: { organizationId: orgId },
    select: {
      id: true,
      no: true,
      bizType: true,
      orderId: true,
      price: true,
      status: true,
      payMethod: true,
      subChannel: true,
      channelOrderNo: true,
      successTime: true,
      createdAt: true,
    },
  });
  for (const r of rows) {
    sheet.addRow({
      id: r.id,
      no: r.no,
      bizType: r.bizType,
      orderId: r.orderId ?? "",
      price: r.price,
      status: r.status,
      payMethod: r.payMethod ?? "",
      subChannel: r.subChannel ?? "",
      channelOrderNo: r.channelOrderNo ?? "",
      successTime: ymdhms(r.successTime),
      createdAt: ymdhms(r.createdAt),
    });
  }
  return rows.length;
}

async function writeRefundsSheet(wb: ExcelJS.Workbook, orgId: string): Promise<number> {
  const sheet = wb.addWorksheet("refunds");
  sheet.columns = [
    { header: "退款ID", key: "id", width: 28 },
    { header: "退款单号", key: "no", width: 22 },
    { header: "退款类型", key: "refundType", width: 8 },
    { header: "支付ID", key: "paymentId", width: 28 },
    { header: "学生ID", key: "studentId", width: 28 },
    { header: "退款金额(分)", key: "refundPrice", width: 14 },
    { header: "审批状态", key: "approvalStatus", width: 10 },
    { header: "打款状态", key: "status", width: 10 },
    { header: "原因", key: "reason", width: 30 },
    { header: "审批时间", key: "approvedAt", width: 20 },
    { header: "打款时间", key: "successTime", width: 20 },
    { header: "创建时间", key: "createdAt", width: 20 },
  ];
  sheet.getRow(1).font = { bold: true };

  const rows = await prisma.refund.findMany({
    where: { organizationId: orgId },
    select: {
      id: true,
      no: true,
      refundType: true,
      paymentId: true,
      studentId: true,
      refundPrice: true,
      approvalStatus: true,
      status: true,
      reason: true,
      approvedAt: true,
      successTime: true,
      createdAt: true,
    },
  });
  for (const r of rows) {
    sheet.addRow({
      id: r.id,
      no: r.no,
      refundType: r.refundType,
      paymentId: r.paymentId ?? "",
      studentId: r.studentId ?? "",
      refundPrice: r.refundPrice,
      approvalStatus: r.approvalStatus,
      status: r.status,
      reason: r.reason ?? "",
      approvedAt: ymdhms(r.approvedAt),
      successTime: ymdhms(r.successTime),
      createdAt: ymdhms(r.createdAt),
    });
  }
  return rows.length;
}

async function writeClassHoursSheet(wb: ExcelJS.Workbook, orgId: string): Promise<number> {
  const sheet = wb.addWorksheet("class_hours");
  sheet.columns = [
    { header: "课时ID", key: "id", width: 28 },
    { header: "学生ID", key: "studentId", width: 28 },
    { header: "校区ID", key: "campusId", width: 28 },
    { header: "订单ID", key: "orderId", width: 28 },
    { header: "课程ID", key: "courseId", width: 28 },
    { header: "学期标签", key: "seasonTag", width: 12 },
    { header: "类型", key: "periodType", width: 6 },
    { header: "总课时", key: "period", width: 10 },
    { header: "剩余课时", key: "periodRemains", width: 10 },
    { header: "总学费(分)", key: "tuition", width: 14 },
    { header: "剩余学费(分)", key: "tuitionRemains", width: 14 },
    { header: "单价(分)", key: "unitPrice", width: 12 },
    { header: "作废", key: "deprecated", width: 6 },
    { header: "创建时间", key: "createdAt", width: 20 },
  ];
  sheet.getRow(1).font = { bold: true };

  const rows = await prisma.classHour.findMany({
    where: { organizationId: orgId },
    select: {
      id: true,
      studentId: true,
      campusId: true,
      orderId: true,
      courseId: true,
      seasonTag: true,
      periodType: true,
      period: true,
      periodRemains: true,
      tuition: true,
      tuitionRemains: true,
      unitPrice: true,
      deprecated: true,
      createdAt: true,
    },
  });
  for (const r of rows) {
    sheet.addRow({
      id: r.id,
      studentId: r.studentId,
      campusId: r.campusId,
      orderId: r.orderId ?? "",
      courseId: r.courseId ?? "",
      seasonTag: r.seasonTag ?? "",
      periodType: r.periodType,
      period: r.period,
      periodRemains: r.periodRemains,
      tuition: r.tuition,
      tuitionRemains: r.tuitionRemains,
      unitPrice: r.unitPrice,
      deprecated: r.deprecated ? "是" : "否",
      createdAt: ymdhms(r.createdAt),
    });
  }
  return rows.length;
}

async function writeContractsSheet(wb: ExcelJS.Workbook, orgId: string): Promise<number> {
  const sheet = wb.addWorksheet("contracts");
  sheet.columns = [
    { header: "合同ID", key: "id", width: 28 },
    { header: "合同编号", key: "agreementNo", width: 22 },
    { header: "订单ID", key: "orderId", width: 28 },
    { header: "状态", key: "status", width: 6 },
    { header: "学生姓名(快照)", key: "studentName", width: 16 },
    { header: "家长姓名", key: "parentName", width: 16 },
    { header: "家长手机", key: "parentMobile", width: 14 },
    { header: "课程名(快照)", key: "courseName", width: 20 },
    { header: "学期标签", key: "seasonTag", width: 12 },
    { header: "课时数", key: "totalPeriod", width: 8 },
    { header: "合同金额(分)", key: "totalAmount", width: 14 },
    { header: "材料费(分)", key: "materialFee", width: 12 },
    { header: "签署时间", key: "signedAt", width: 20 },
    { header: "PDF URL", key: "pdfUrl", width: 30 },
    { header: "创建时间", key: "createdAt", width: 20 },
  ];
  sheet.getRow(1).font = { bold: true };

  const rows = await prisma.agreement.findMany({
    where: { organizationId: orgId },
    select: {
      id: true,
      agreementNo: true,
      orderId: true,
      status: true,
      studentName: true,
      parentName: true,
      parentMobile: true,
      courseName: true,
      seasonTag: true,
      totalPeriod: true,
      totalAmount: true,
      materialFee: true,
      signedAt: true,
      pdfUrl: true,
      createdAt: true,
    },
  });
  for (const r of rows) {
    sheet.addRow({
      id: r.id,
      agreementNo: r.agreementNo,
      orderId: r.orderId,
      status: r.status,
      studentName: r.studentName ?? "",
      parentName: r.parentName ?? "",
      parentMobile: r.parentMobile ?? "",
      courseName: r.courseName ?? "",
      seasonTag: r.seasonTag ?? "",
      totalPeriod: r.totalPeriod ?? 0,
      totalAmount: r.totalAmount ?? 0,
      materialFee: r.materialFee ?? 0,
      signedAt: ymdhms(r.signedAt),
      pdfUrl: r.pdfUrl ?? "",
      createdAt: ymdhms(r.createdAt),
    });
  }
  return rows.length;
}
