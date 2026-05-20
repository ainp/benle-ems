/**
 * 合同签署 & 自动分份生成模块
 * 新流程：家长扫码签署一次 → 后端按合规规则自动拆分生成多份已签署合同
 * 合规要求：每份合同 ≤40课时、≤5000元、≤3个月
 */

import { prisma } from "@/lib/prisma";
import { uploadFile } from "@/services/upload.service";
import { generateAgreementPdf } from "@/services/agreement-pdf.service";

/** 每份合同最大课时数（国家政策） */
const MAX_PERIOD_PER_CONTRACT = 40;
/** 每份合同最大金额（分）：5000元 */
const MAX_AMOUNT_PER_CONTRACT = 500000;

/** 生成合同编号：AG{YYYYMMDD}{6位随机} */
function generateAgreementNo(): string {
  const d = new Date();
  const date = [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("");
  return `AG${date}${String(Math.floor(Math.random() * 999999)).padStart(6, "0")}`;
}

interface SplitResult {
  sequenceNo: number;
  period: number;
  amount: number; // 分
}

/**
 * 分份算法：按课时拆分，确保每份 ≤40课时 且 ≤5000元
 * 课时单价 = payPrice / period（整数除法向下取整）
 * 最后一份用差值补平，避免四舍五入累积误差
 */
function splitContracts(totalPeriod: number, payPrice: number): SplitResult[] {
  if (totalPeriod <= 0) return [];

  const unitPrice = Math.floor(payPrice / totalPeriod);
  const numContracts = Math.ceil(totalPeriod / MAX_PERIOD_PER_CONTRACT);
  const results: SplitResult[] = [];
  let usedPeriod = 0;
  let usedAmount = 0;

  for (let i = 0; i < numContracts; i++) {
    const isLast = i === numContracts - 1;
    const period = isLast
      ? totalPeriod - usedPeriod
      : MAX_PERIOD_PER_CONTRACT;
    const amount = isLast ? payPrice - usedAmount : unitPrice * period;

    results.push({ sequenceNo: i + 1, period, amount });
    usedPeriod += period;
    usedAmount += amount;
  }

  // 二次检查：如果某份金额超过5000元，需要进一步拆分
  const finalResults: SplitResult[] = [];
  let seq = 1;
  for (const r of results) {
    if (r.amount > MAX_AMOUNT_PER_CONTRACT) {
      const subCount = Math.ceil(r.amount / MAX_AMOUNT_PER_CONTRACT);
      const subPeriod = Math.floor(r.period / subCount);
      const subUnitPrice = Math.floor(r.amount / r.period);
      let subUsedPeriod = 0;
      let subUsedAmount = 0;

      for (let j = 0; j < subCount; j++) {
        const isSubLast = j === subCount - 1;
        const p = isSubLast ? r.period - subUsedPeriod : subPeriod;
        const a = isSubLast ? r.amount - subUsedAmount : subUnitPrice * p;
        finalResults.push({ sequenceNo: seq++, period: p, amount: a });
        subUsedPeriod += p;
        subUsedAmount += a;
      }
    } else {
      finalResults.push({ ...r, sequenceNo: seq++ });
    }
  }

  return finalResults;
}

/** 计算第N份合同的签署日期：第1份=当前日期，第N份=当前日期+(N-1)*3个月 */
function calcSignDate(baseDate: Date, index: number): Date {
  const d = new Date(baseDate);
  d.setMonth(d.getMonth() + index * 3);
  return d;
}

/** 签署输入数据 */
export interface SignOrderInput {
  parentName: string;
  parentIdNo: string;
  parentMobile: string;
  parentAddress?: string;
  parentRelation: string;
  studentGender?: number;
  studentBirthday?: string;
  studentGrade?: string;
  studentSchool?: string;
  signatureData: string; // base64 PNG
}

/** 签名 URL 占位符：表示后台正在上传 */
const SIGNATURE_URL_PENDING = "pending://uploading";

/**
 * 后台延迟启动时间（ms）：让前端先轮询命中、关闭弹窗，再开始重活
 * 关键：PDFKit 渲染是同步 CPU 操作，并发会饿死 HTTP handler 队列，必须串行 + 延迟
 */
const BACKGROUND_DELAY_MS = 1500;

/**
 * 后台异步处理：上传签名图 → 更新 signatureUrl → 串行生成 PDF
 * - 延迟启动：让前端管理端有时间轮询命中并关闭 QR 弹窗
 * - 串行 PDF：避免多份合同并发 PDFKit 渲染压垮单线程 event loop
 */
async function processSignaturesAndPdfsAsync(
  agreementIds: string[],
  signatureBase64: string,
): Promise<void> {
  // 0. 让步给前端轮询：1.5s 后才启动重活
  await new Promise<void>((resolve) => setTimeout(resolve, BACKGROUND_DELAY_MS));

  // 1. 上传签名图片（I/O 异步，不阻塞 event loop）
  let signatureUrl = "";
  try {
    const base64Data = signatureBase64.replace(/^data:image\/\w+;base64,/, "");
    const buffer = Buffer.from(base64Data, "base64");
    const result = await uploadFile(buffer, "image/png", "signatures");
    signatureUrl = result.url;
  } catch (err) {
    console.error("[合同签署][后台] 签名图上传失败，使用 base64 兜底", err);
    signatureUrl = signatureBase64.slice(0, 500);
  }

  // 2. 批量替换 agreement.signatureUrl
  try {
    await prisma.agreement.updateMany({
      where: { id: { in: agreementIds }, signatureUrl: SIGNATURE_URL_PENDING },
      data: { signatureUrl },
    });
  } catch (err) {
    console.error("[合同签署][后台] 更新 signatureUrl 失败", err);
    return; // 不触发 PDF（PDF 生成依赖 signatureUrl）
  }

  // 3. 串行生成各份合同 PDF（每份失败不影响下一份）
  //    串行而非并发：避免多个 PDFKit 同时渲染压垮单线程
  for (const agId of agreementIds) {
    try {
      await generateAgreementPdf(agId);
    } catch (err) {
      console.error(`[合同PDF] 生成失败: ${agId}`, err);
    }
  }
}

/**
 * 为订单一次性签署并生成所有合同
 * 1. 同步：保存监护人信息 + 创建 agreement 记录（signatureUrl 占位）
 * 2. 立即返回响应（管理端轮询尽快命中）
 * 3. 后台 fire-and-forget：上传签名图 + 替换占位 URL + 触发 PDF 生成
 */
export async function signAndGenerateAgreements(
  orderId: string,
  input: SignOrderInput
): Promise<{ agreementCount: number }> {
  // 1. 查询订单信息（含期明细，用于"一期一合同"生成）
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      items: { include: { periods: { orderBy: { seqNo: "asc" } } } },
      student: {
        select: {
          id: true,
          name: true,
          detail: { select: { id: true, parentName: true } },
        },
      },
      agreements: { select: { id: true } },
    },
  });

  if (!order) throw new Error("订单不存在");

  // 幂等检查：如果已有合同记录，说明已签署过
  if (order.agreements.length > 0) {
    throw new Error("该订单合同已签署，请勿重复操作");
  }

  // 只处理课程项（period > 0）
  const courseItems = order.items.filter((item) => item.period > 0);
  if (courseItems.length === 0) {
    throw new Error("该订单无课程项，无需签署合同");
  }

  // 2. 签名占位（后台异步上传后会被替换）
  const signatureUrl = SIGNATURE_URL_PENDING;

  // 3. 保存监护人信息到 StudentDetail
  if (order.student.detail) {
    await prisma.studentDetail.update({
      where: { id: order.student.detail.id },
      data: {
        parentName: input.parentName,
        parentIdNo: input.parentIdNo,
        parentRelation: input.parentRelation,
        detailAddress: input.parentAddress || undefined,
      },
    });
  }

  // 更新学生手机号（如果提供了监护人手机）
  if (input.parentMobile) {
    await prisma.student.update({
      where: { id: order.student.id },
      data: { mobile: input.parentMobile },
    });
  }

  // 4. 分份并创建合同
  const now = new Date();
  const agreementIds: string[] = [];

  for (const item of courseItems) {
    // Phase 4 批次 4：优先按 OrderItemPeriod 一期一合同（已退费期跳过）
    if (item.periods && item.periods.length > 0) {
      const activePeriods = item.periods.filter((p) => !p.refundedAt);
      let seq = 1;
      for (const p of activePeriods) {
        const periodAmount = p.tuition + p.textbookPaid;
        // 合规兜底：若某期超 40 课时或 5000 元，仍按旧算法再拆
        if (p.periodHours > MAX_PERIOD_PER_CONTRACT || periodAmount > MAX_AMOUNT_PER_CONTRACT) {
          const subSplits = splitContracts(p.periodHours, periodAmount);
          for (const s of subSplits) {
            const signDate = calcSignDate(now, seq - 1);
            const ag = await prisma.agreement.create({
              data: {
                orderId, orderItemId: item.id, orderItemPeriodId: p.id,
                agreementNo: generateAgreementNo(),
                sequenceNo: seq++, status: 1,
                studentName: order.student.name, studentGender: input.studentGender,
                studentBirthday: input.studentBirthday ? new Date(input.studentBirthday) : undefined,
                studentGrade: input.studentGrade, studentSchool: input.studentSchool,
                parentName: input.parentName, parentIdNo: input.parentIdNo,
                parentMobile: input.parentMobile, parentAddress: input.parentAddress,
                parentRelation: input.parentRelation,
                courseName: item.courseName, seasonTag: item.seasonTag,
                totalPeriod: s.period, totalAmount: s.amount,
                materialFee: 0,
                signatureUrl, signedAt: signDate,
              },
            });
            agreementIds.push(ag.id);
          }
        } else {
          const signDate = calcSignDate(now, seq - 1);
          const ag = await prisma.agreement.create({
            data: {
              orderId, orderItemId: item.id, orderItemPeriodId: p.id,
              agreementNo: generateAgreementNo(),
              sequenceNo: seq++, status: 1,
              studentName: order.student.name, studentGender: input.studentGender,
              studentBirthday: input.studentBirthday ? new Date(input.studentBirthday) : undefined,
              studentGrade: input.studentGrade, studentSchool: input.studentSchool,
              parentName: input.parentName, parentIdNo: input.parentIdNo,
              parentMobile: input.parentMobile, parentAddress: input.parentAddress,
              parentRelation: input.parentRelation,
              courseName: item.courseName, seasonTag: item.seasonTag,
              totalPeriod: p.periodHours, totalAmount: periodAmount,
              materialFee: p.textbookPaid,
              signatureUrl, signedAt: signDate,
            },
          });
          agreementIds.push(ag.id);
        }
      }
    } else {
      // 旧兜底：无期模板的订单项，按旧合规算法拆分
      const splits = splitContracts(item.period, item.payPrice);
      for (const split of splits) {
        const signDate = calcSignDate(now, split.sequenceNo - 1);
        const agreement = await prisma.agreement.create({
          data: {
            orderId, orderItemId: item.id,
            agreementNo: generateAgreementNo(),
            sequenceNo: split.sequenceNo, status: 1,
            studentName: order.student.name, studentGender: input.studentGender,
            studentBirthday: input.studentBirthday ? new Date(input.studentBirthday) : undefined,
            studentGrade: input.studentGrade, studentSchool: input.studentSchool,
            parentName: input.parentName, parentIdNo: input.parentIdNo,
            parentMobile: input.parentMobile, parentAddress: input.parentAddress,
            parentRelation: input.parentRelation,
            courseName: item.courseName, seasonTag: item.seasonTag,
            totalPeriod: split.period, totalAmount: split.amount,
            signatureUrl, signedAt: signDate,
          },
        });
        agreementIds.push(agreement.id);
      }
    }
  }

  // 5. fire-and-forget：上传签名图 → 替换占位 URL → 触发 PDF 生成
  //    主响应不等这步，管理端轮询能在 ~200ms 内命中 agreement
  void processSignaturesAndPdfsAsync(agreementIds, input.signatureData).catch((err) =>
    console.error(`[合同签署][后台] 整体处理失败 order=${order.no}`, err),
  );

  // 同步搜索索引：所有新建合同 doc 上链
  const { upsertAgreementDoc, fireSearchSync } = await import("./search.service");
  for (const aid of agreementIds) {
    fireSearchSync(`upsertAgreementDoc(generate:${order.no})`, upsertAgreementDoc(aid));
  }

  console.log(
    `[合同签署] 订单 ${order.no}: 一次签署生成 ${agreementIds.length} 份合同（签名图 + PDF 异步处理中）`
  );

  return { agreementCount: agreementIds.length };
}
