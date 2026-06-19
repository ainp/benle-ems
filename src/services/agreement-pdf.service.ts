/**
 * 合同 PDF 生成服务
 * 用 PDFKit 程序化绘制 A4 两页合同（正面表格 + 背面条款）
 */

import PDFDocument from "pdfkit";
import path from "path";
import { uploadFile } from "@/services/upload.service";
import { prisma } from "@/lib/prisma";
import { signAttachmentUrl } from "@/lib/qiniu";
import { extractLegacyDisplayValues, type LegacyAgreementFormData } from "@/lib/agreement-form-data";

// A4 尺寸（pt）
const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN_L = 50;
const MARGIN_R = 50;
const CONTENT_W = PAGE_W - MARGIN_L - MARGIN_R;

interface AgreementPdfData {
  agreementNo: string;
  sequenceNo: number; // 第几份合同
  // 校方
  companyName: string;
  phone: string;
  legalRep: string;
  address: string;
  sealUrl: string | null;
  sealBuffer: Buffer | null; // 预下载的公章图片
  city: string;
  district: string;
  // 学员
  studentName: string;
  studentGender: string;
  studentBirthday: string;
  studentGrade: string;
  studentSchool: string;
  // 监护人
  parentName: string;
  parentIdNo: string;
  parentMobile: string;
  parentAddress: string;
  parentRelation: string;
  // 课程
  courseName: string;
  seasonTag: string;
  totalPeriod: number;
  totalAmount: number; // 分 — 纯学费
  materialFee: number; // 分 — 教材费（按份均摊）
  payMethod: string;
  // 签署
  signatureUrl: string | null;
  signatureBuffer: Buffer | null; // 预下载的签名图片
  signedAt: Date;

  // 迁移合同视觉对齐 override（来自旧 form_data；新签合同为 null → 走默认逻辑）
  legacyTuitionCents?: number | null; // 学费原价（旧版"学费"显示的是原价 period_price）
  legacyPayableCents?: number | null; // 应付总额（旧版 pay_price）
  legacyActualPaidCents?: number | null; // 实付总额（旧版 total_price）
  remark?: string | null; // 备注（旧版备注框文案，如"校长特批优惠…"）
  representativeName?: string | null; // 校方代表/经办人（旧版"代表/校方授权代表签字"用经办人，非法人）
  representativeSignBuffer?: Buffer | null; // 校方代表手写签名图（旧版有；新签合同 null）
  legacyMaterialCents?: number | null; // 培训材料费（旧版 material_price；迁移单无 period=0 教材项，均摊算 0 → 用此覆盖）
  legacyCourseYear?: string | null; // "2026"
  legacyStage?: number | null; // 期号
}

/** 金额（分）→ 元字符串 */
function yuan(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** 日期格式化 */
function fmtDate(d: Date): { y: string; m: string; d: string } {
  return {
    y: String(d.getFullYear()),
    m: String(d.getMonth() + 1).padStart(2, "0"),
    d: String(d.getDate()).padStart(2, "0"),
  };
}

/** 获取中文字体路径 */
function getFontPath(): string {
  // standalone 模式下 process.cwd() 指向 .next/standalone
  // 字体在 public/fonts/ 下，构建时会复制到 standalone/public/
  const candidates = [
    path.join(process.cwd(), "public/fonts/NotoSansSC-Regular.ttf"),
    path.join(process.cwd(), "../public/fonts/NotoSansSC-Regular.ttf"),
  ];
  // 直接返回第一个，PDFKit 会在文件不存在时报错
  return candidates[0];
}

/** 组装合同 PDF 渲染数据（查库 + 预下载图片 + 注入迁移合同 override） */
async function buildAgreementPdfData(agreementId: string): Promise<AgreementPdfData> {
  // 查询合同完整信息
  const agreement = await prisma.agreement.findUniqueOrThrow({
    where: { id: agreementId },
    include: {
      order: {
        select: {
          campus: {
            select: {
              name: true,
              address: true,
              contactMobile: true,
              city: true,
              district: true,
              contractCompanyName: true,
              contractLegalRep: true,
              contractSealUrl: true,
            },
          },
          payment: { select: { payMethod: true } },
          items: { select: { period: true, payPrice: true, courseName: true } },
          agreements: { select: { id: true }, orderBy: { sequenceNo: "asc" } },
        },
      },
    },
  });

  const campus = agreement.order.campus;

  // 计算教材费：从订单的教材项（period=0）获取总教材费，按合同份数均摊
  const materialItems = agreement.order.items.filter((i) => i.period === 0);
  const totalMaterialFee = materialItems.reduce((sum, i) => sum + i.payPrice, 0);
  const agreementCount = agreement.order.agreements.length || 1;
  // 均摊教材费（最后一份补差值）
  const isLastAgreement =
    agreement.order.agreements[agreementCount - 1]?.id === agreement.id;
  const perMaterialFee = Math.floor(totalMaterialFee / agreementCount);
  const materialFee = isLastAgreement
    ? totalMaterialFee - perMaterialFee * (agreementCount - 1)
    : perMaterialFee;

  // 预下载签名图片：私有 Bucket /api/file/{key} → 签七牛 CDN；旧 CDN http / data: base64 不受影响
  let signatureBuffer: Buffer | null = null;
  if (agreement.signatureUrl) {
    const sigFetchUrl = signAttachmentUrl(agreement.signatureUrl);
    if (sigFetchUrl.startsWith("data:")) {
      try {
        const base64 = sigFetchUrl.replace(/^data:image\/\w+;base64,/, "");
        signatureBuffer = Buffer.from(base64, "base64");
      } catch { /* 忽略 */ }
    } else if (sigFetchUrl.startsWith("http")) {
      try {
        const res = await fetch(sigFetchUrl);
        if (res.ok) signatureBuffer = Buffer.from(await res.arrayBuffer());
      } catch { /* 忽略下载失败 */ }
    }
  }

  // 预下载公章图片
  let sealBuffer: Buffer | null = null;
  if (campus.contractSealUrl) {
    try {
      // 私有 Bucket 相对路径 /api/file/{key} → 现签七牛 CDN URL（http 完整 URL / data: 不受影响）
      const sealFetchUrl = signAttachmentUrl(campus.contractSealUrl);
      if (sealFetchUrl.startsWith("http")) {
        const res = await fetch(sealFetchUrl);
        if (res.ok) sealBuffer = Buffer.from(await res.arrayBuffer());
      } else if (sealFetchUrl.startsWith("data:")) {
        const base64 = sealFetchUrl.replace(/^data:image\/\w+;base64,/, "");
        sealBuffer = Buffer.from(base64, "base64");
      }
    } catch { /* 忽略公章下载失败 */ }
  }

  const data: AgreementPdfData = {
    agreementNo: agreement.agreementNo,
    sequenceNo: agreement.sequenceNo,
    companyName: campus.contractCompanyName || campus.name,
    phone: campus.contactMobile || "",
    legalRep: campus.contractLegalRep || "",
    address: campus.address || "",
    sealUrl: campus.contractSealUrl,
    sealBuffer,
    city: campus.city || "",
    district: campus.district || "",
    studentName: agreement.studentName || "",
    studentGender: agreement.studentGender === 1 ? "男" : agreement.studentGender === 0 ? "女" : "",
    studentBirthday: agreement.studentBirthday
      ? agreement.studentBirthday.toISOString().split("T")[0]
      : "",
    studentGrade: agreement.studentGrade || "",
    studentSchool: agreement.studentSchool || "",
    parentName: agreement.parentName || "",
    parentIdNo: agreement.parentIdNo || "",
    parentMobile: agreement.parentMobile || "",
    parentAddress: agreement.parentAddress || "",
    parentRelation: agreement.parentRelation || "",
    courseName: agreement.courseName || "",
    seasonTag: agreement.seasonTag || "",
    totalPeriod: agreement.totalPeriod || 0,
    totalAmount: agreement.totalAmount || 0,
    materialFee,
    payMethod: agreement.order.payment?.payMethod || "",
    signatureUrl: agreement.signatureUrl,
    signatureBuffer,
    signedAt: agreement.signedAt || new Date(),
  };

  // 迁移合同（formDataJson 非空）→ 注入旧版展示值，做到与旧系统 PDF 视觉一致
  const fd = agreement.formDataJson as LegacyAgreementFormData | null;
  if (fd && typeof fd === "object") {
    const legacy = extractLegacyDisplayValues(fd);
    data.legacyTuitionCents = legacy.tuitionOriginalCents;
    data.legacyPayableCents = legacy.payableCents;
    data.legacyActualPaidCents = legacy.actualPaidCents;
    data.remark = legacy.remark;
    data.representativeName = legacy.representative;
    data.legacyMaterialCents = legacy.materialCents;
    data.legacyCourseYear = legacy.courseYear || null;
    data.legacyStage = legacy.stage;

    // 校方代表手写签名（旧 CDN http，按需 fetch，不 re-host）
    const repSign = typeof fd.representative_sign === "string" ? fd.representative_sign : null;
    if (repSign) {
      const repFetchUrl = signAttachmentUrl(repSign);
      if (repFetchUrl.startsWith("http")) {
        try {
          const res = await fetch(repFetchUrl);
          if (res.ok) data.representativeSignBuffer = Buffer.from(await res.arrayBuffer());
        } catch { /* 忽略下载失败，降级文字 */ }
      }
    }
  }

  return data;
}

/** 按需渲染合同 PDF 为 Buffer（不落盘、不写库）——查看合同走此入口，每次现生成 */
export async function renderAgreementPdfBuffer(agreementId: string): Promise<Buffer> {
  const data = await buildAgreementPdfData(agreementId);
  return renderPdf(data);
}

/** 生成合同 PDF 并上传七牛、回写 pdfUrl，返回 URL（新签流程 fire-and-forget 用） */
export async function generateAgreementPdf(agreementId: string): Promise<string> {
  const data = await buildAgreementPdfData(agreementId);
  const pdfBuffer = await renderPdf(data);

  let pdfUrl: string;
  try {
    const result = await uploadFile(pdfBuffer, "application/pdf", "agreements");
    pdfUrl = result.url;
  } catch {
    console.warn("[合同PDF] 上传失败，PDF 已生成但未上传");
    return "";
  }

  await prisma.agreement.update({
    where: { id: agreementId },
    data: { pdfUrl },
  });

  console.log(`[合同PDF] 生成成功: ${data.agreementNo} → ${pdfUrl}`);
  return pdfUrl;
}

/** 渲染 PDF 为 Buffer */
async function renderPdf(data: AgreementPdfData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const fontPath = getFontPath();
    // font 参数直接指定中文字体，避免 PDFKit 加载默认 Helvetica.afm
    const doc = new PDFDocument({ size: "A4", margin: 0, font: fontPath });
    const chunks: Buffer[] = [];

    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    // 注册别名方便后续使用
    doc.registerFont("CN", fontPath);

    // ===== 第1页：正面合同表格 =====
    renderFrontPage(doc, data);

    // ===== 第2页：背面条款 =====
    doc.addPage({ size: "A4", margin: 0 });
    renderBackPage(doc, data);

    doc.end();
  });
}

/** 绘制带下划线的填写值 */
function drawField(doc: PDFKit.PDFDocument, label: string, value: string, x: number, y: number, fieldWidth: number) {
  doc.font("CN").fontSize(9);
  const labelW = doc.widthOfString(label);
  doc.text(label, x, y);
  // 下划线上写值
  const valX = x + labelW;
  doc.text(value || "", valX, y, { width: fieldWidth - labelW, align: "left" });
  // 画下划线
  doc
    .moveTo(valX, y + 12)
    .lineTo(valX + fieldWidth - labelW, y + 12)
    .lineWidth(0.5)
    .stroke("#000");
}

/** 第1页：正面 */
function renderFrontPage(doc: PDFKit.PDFDocument, data: AgreementPdfData) {
  let y = 40;

  // 标题
  doc.font("CN").fontSize(18).text("本乐戏剧学生就读协议", 0, y, { align: "center", width: PAGE_W });
  y += 35;

  // 合同编号（右上角小字）
  doc.fontSize(7).text(`编号: ${data.agreementNo}`, PAGE_W - MARGIN_R - 160, y - 15, { width: 160, align: "right" });

  // ===== 甲方（校方）信息 =====
  const colL = MARGIN_L;
  const colR = PAGE_W / 2 + 10;
  const fw1 = 200; // 左列字段宽度
  const fw2 = 215; // 右列字段宽度

  drawField(doc, "校方：", data.companyName, colL, y, fw1);
  drawField(doc, "乙方（接受培训方监护人）：", data.parentName, colR, y, fw2);
  y += 22;

  drawField(doc, "电话：", data.phone, colL, y, fw1);
  drawField(doc, "学员姓名：", data.studentName, colR, y, 100);
  doc.text("性别：", colR + 115, y);
  doc.text(data.studentGender, colR + 145, y);
  doc.text("出生日期：", colR + 165, y);
  doc.text(data.studentBirthday, colR + 210, y);
  y += 22;

  drawField(doc, "代表：", data.representativeName || data.legalRep, colL, y, fw1);
  drawField(doc, "身份证件类型及号码：", data.parentIdNo, colR, y, fw2);
  y += 22;

  drawField(doc, "办学地址：", data.address, colL, y, fw1);
  drawField(doc, "就读学校：", data.studentSchool, colR, y, 120);
  drawField(doc, "就读年级：", data.studentGrade, colR + 135, y, 80);
  y += 22;

  doc.text("", colL, y); // 左列留空
  drawField(doc, "监护人姓名：", data.parentName, colR, y, 120);
  drawField(doc, "与学员关系：", data.parentRelation, colR + 135, y, 80);
  y += 22;

  drawField(doc, "", "", colL, y, fw1);
  drawField(doc, "联系电话：", data.parentMobile, colR, y, fw2);
  y += 22;

  drawField(doc, "", "", colL, y, fw1);
  drawField(doc, "联系地址：", data.parentAddress, colR, y, fw2);
  y += 22;

  drawField(doc, "", "", colL, y, fw1);
  drawField(doc, "身份证件类型及号码：", data.parentIdNo, colR, y, fw2);
  y += 30;

  // ===== 说明段落 =====
  doc.font("CN").fontSize(9);
  const desc =
    "校方、乙方皆了解并认可协议对彼此的约束，乙方已经了解校方将为学生提供本乐戏剧课程。双方皆同意此协议内容。为了保证教学效果，校方、乙方必须遵守及履行下列义务：";
  doc.text(desc, MARGIN_L, y, { width: CONTENT_W, lineGap: 3 });
  y += 40;

  // ===== 一、课程及费用 =====
  doc.font("CN").fontSize(10).text("一、课程及费用：", MARGIN_L, y);
  y += 18;
  doc.fontSize(9).text("请填写学生常规课时的课程内容、学习季度、课时数、学费与培训材料费：", MARGIN_L + 20, y);
  y += 25;

  // 居中显示课程信息
  const cx = PAGE_W / 2;
  doc.fontSize(11).font("CN");
  doc.text(`课程内容：${data.courseName}`, cx - 100, y, { width: 200, align: "center" });
  y += 22;

  // 迁移合同用旧版课程年/期号；新签合同用签署年 + sequenceNo
  const yr = (data.legacyCourseYear || `20${data.signedAt.getFullYear().toString().slice(2)}`).slice(2);
  const stageNo = data.legacyStage ?? data.sequenceNo;
  doc.text(`20${yr}年${stageNo}期${data.totalPeriod}课时`, cx - 100, y, {
    width: 200,
    align: "center",
  });
  y += 22;

  // 学费：迁移合同显示原价 period_price（与旧版一致），新签合同显示 totalAmount
  const tuitionCents = data.legacyTuitionCents ?? data.totalAmount;
  doc.text(`学费${yuan(tuitionCents)}元`, cx - 100, y, { width: 200, align: "center" });
  y += 22;

  const materialDisplayCents = data.legacyMaterialCents ?? data.materialFee;
  doc.text(`培训材料费${yuan(materialDisplayCents)}元`, cx - 100, y, { width: 200, align: "center" });
  y += 35;

  // ===== 二、付款安排 =====
  doc.fontSize(10).text("二、付款安排：", MARGIN_L, y);
  y += 20;

  const totalWithMaterial = data.totalAmount + data.materialFee;
  // 迁移合同：应付=pay_price、实付=total_price（旧版应付≠实付，差额=优惠）；新签合同两者相等
  const payableCents = data.legacyPayableCents ?? totalWithMaterial;
  const actualPaidCents = data.legacyActualPaidCents ?? totalWithMaterial;
  doc.fontSize(9);
  drawField(doc, "应付总金额￥", yuan(payableCents), MARGIN_L, y, 200);
  y += 22;

  drawField(doc, "实付总金额￥", yuan(actualPaidCents), MARGIN_L, y, 200);
  y += 22;

  // 付款方式勾选（手绘方框+勾号，避免字体不支持 ☑☐ 符号）
  const pm = data.payMethod;
  doc.text("付款方式（", MARGIN_L, y);
  let pmX = MARGIN_L + doc.widthOfString("付款方式（");
  const pmItems: [string, string][] = [["wechat", "微信"], ["alipay", "支付宝"], ["offline", "第三方"]];
  for (const [key, label] of pmItems) {
    // 绘制8x8方框
    doc.rect(pmX, y + 1, 8, 8).lineWidth(0.5).stroke("#000");
    if (pm === key) {
      // 绘制勾号
      doc.save().lineWidth(1.2)
        .moveTo(pmX + 1.5, y + 5.5)
        .lineTo(pmX + 3.5, y + 8)
        .lineTo(pmX + 7, y + 2)
        .stroke("#000")
        .restore();
    }
    doc.text(label, pmX + 10, y);
    pmX += 10 + doc.widthOfString(label) + 8;
    if (key !== "offline") { doc.text("、", pmX - 8, y); }
  }
  doc.text("）", pmX - 6, y);
  y += 22;

  const sd = fmtDate(data.signedAt);
  doc.text(`付款日：${sd.y}年${sd.m}月${sd.d}日`, MARGIN_L, y);
  y += 35;

  // ===== 备注框 =====
  const remarkX = PAGE_W / 2 + 20;
  const remarkY = y - 120;
  doc.rect(remarkX, remarkY, 200, 100).lineWidth(0.5).stroke("#000");
  doc.fontSize(9).text("备注：", remarkX + 5, remarkY + 5);
  if (data.remark) {
    doc.fontSize(8).text(data.remark, remarkX + 5, remarkY + 20, { width: 190, lineGap: 2 });
  }

  // ===== 三、签署 =====
  doc.fontSize(10).text("三、签署：", MARGIN_L, y);
  y += 20;

  doc.fontSize(9);
  doc.text("校方：", MARGIN_L, y);
  doc.text("乙方：", colR, y);
  y += 30;

  // 公章位置
  if (data.sealBuffer) {
    try {
      doc.image(data.sealBuffer, MARGIN_L + 10, y - 15, { width: 100, height: 100 });
    } catch { /* 忽略公章图片错误 */ }
  } else {
    doc.text("（公章）", MARGIN_L + 30, y);
  }

  doc.text("本人在此声明已阅读并接受本协议背页所列所有条款", colR, y, { width: 200 });
  y += 25;

  // 校方授权代表签字：迁移合同有手写签名图则画图，否则降级文字
  doc.font("CN").fontSize(9);
  const repLabel = "校方授权代表签字：";
  doc.text(repLabel, MARGIN_L, y);
  const repValX = MARGIN_L + doc.widthOfString(repLabel);
  const repLineW = 200 - doc.widthOfString(repLabel);
  if (data.representativeSignBuffer) {
    try {
      doc.image(data.representativeSignBuffer, repValX, y - 10, { width: 90, height: 35 });
    } catch { /* 忽略签名图片错误 */ }
  } else {
    doc.text(data.representativeName || data.legalRep || "", repValX, y, { width: repLineW, align: "left" });
  }
  doc.moveTo(repValX, y + 12).lineTo(repValX + repLineW, y + 12).lineWidth(0.5).stroke("#000");
  // 乙方签名图片 — 放在签字位置上
  doc.text("签字（接受培训方监护人）：", colR, y);
  const sigX = colR + doc.widthOfString("签字（接受培训方监护人）：");
  if (data.signatureBuffer) {
    try {
      doc.image(data.signatureBuffer, sigX, y - 10, { width: 90, height: 35 });
    } catch { /* 忽略签名图片错误 */ }
  } else {
    // 无签名图片时降级显示姓名
    doc.text(data.parentName, sigX, y);
  }
  // 画下划线
  doc
    .moveTo(sigX, y + 12)
    .lineTo(sigX + 100, y + 12)
    .lineWidth(0.5)
    .stroke("#000");
  y += 22;

  doc.text(`日期：${sd.y}年${sd.m}月${sd.d}日`, MARGIN_L, y);
  doc.text(`日期：${sd.y}年${sd.m}月${sd.d}日`, colR, y);
  y += 30;

  doc.fontSize(8).text("请翻阅背页所列之详细条款", PAGE_W - MARGIN_R - 150, y, { width: 150, align: "right" });

  // 页脚
  doc
    .fontSize(7)
    .fillColor("#888")
    .text("本乐 · Beloved — 青少儿戏剧教育社区", MARGIN_L, PAGE_H - 30, { width: CONTENT_W, align: "center" });
  doc.fillColor("#000");
}

/** 第2页：背面条款 */
function renderBackPage(doc: PDFKit.PDFDocument, data: AgreementPdfData) {
  doc.font("CN").fontSize(7).fillColor("#000");

  const colW = CONTENT_W / 2 - 10;
  const colLX = MARGIN_L;
  const colRX = PAGE_W / 2 + 5;
  let yL = 40;
  let yR = 40;

  // 左右两栏排版条款文本
  const leftText = `根据《中华人民共和国教育法》《中华人民共和国民办教育促进法》等有关法律、法规的规定，甲乙双方遵循平等、自愿、公平、诚实、守信的原则，遵循教育规律和青少年健康成长规律，经协商一致，签订本合同。

第一条 适用对象
本合同适用受培训者（学员）一般为在校的中小学生。

第二条 校方的权利和义务
（一）校方有权按照国家有关政策规定和合同约定收取培训费用。校方收取培训费用后应当及时向乙方开具正规发票。（按照国家有关政策要求，培训机构不得一次性向乙方收取或变相收取时间跨度超过3个月的费用；线上培训机构按课时收费的，每科不得一次性收取超过60课时的费用。）
（二）校方应当向乙方明示办学许可证、营业执照（或事业单位法人证书、民办非企业单位登记证书）、收费项目、收费标准、办学事项、退费办法、上课时间和服务承诺等内容，公开透明培训，接受社会监督，校方不得在公示的项目和标准外向乙方收取其他费用。
（三）校方可以依照相关法律法规制定适合其机构自身的培训管理制度并在校方培训场所醒目位置进行公示，校方有权要求乙方遵照执行，以确保培训活动顺利进行。
（四）校方开设培训项目符合国家及培训场所所在地有关规定，遵循教育规律和学生身心发展规律，校方及校方的教职员工不得以任何方式向学员传播、讲授违反相关法律法规的培训内容。
（五）校方保证，按照国家有关政策要求配备与培训项目及培训规模相适应的教学及实训设施设备，配备与培训类别、层次及规模相适应的专兼职培训队伍，从事中小学学科知识培训的人员具有相应的教师资格，聘用的外籍从业人员符合国家有关规定。校方应加强对所聘用人员的管理，确保不出现打骂、猥亵、虐待等损害学员身心健康或合法权益的行为。
（六）校方应确保提供给学员的培训班次与学员所处年级相匹配，提供的培训安排与乙方当地教育行政部门规定的教学时间不存在冲突。
（七）校方拥有与本协议工作内容相关的乙方的姓名、影像、肖像、形象及声音等的使用权。
（八）校方应做好消防、食品、公共卫生等安全管理，落实安全防范措施，建立健全安全管理制度和应急预警处理机制，防范各类安全责任事故发生。每次培训课程结束后，校方应确保学员被乙方安全接走，双方另有约定的除外。
（九）校方若改变培训方式，需双方协商一致。
（十）校方应当依法保护在签订和履行合同过程中获悉的乙方及学员个人信息，不得泄露或者以其它不正当的方式使用乙方及学员个人隐私信息。未经乙方书面同意，校方不得擅自使用乙方及学员的姓名、肖像、影像用于商业用途。
（十一）未经乙方书面同意，校方不得将本合同约定的培训服务转让给第三方，不得擅自将学员转交给第三方机构进行培训。
（十二）校方应当设置处理合同和服务争议的内设部门或者专员，校方的客服电话为：${data.phone}。

第三条 乙方的权利和义务
（一）乙方有按照本合同的约定接受校方培训服务的权利。
（二）乙方对培训过程以及培训人员的从业背景和执教信息享有知情权。乙方可以通过公开课、学习报告等适当方式了解学员的学习状况，校方应当为乙方提供方便，接受乙方监督。
（三）乙方应当按时足额向校方缴纳培训费用。
（四）乙方及学员应当自觉遵守校方的各项培训管理制度和课堂纪律，不得妨碍其他学员的正常学习活动。乙方应当自觉遵守培训场所的各种安全规定，不从事危害自身或者他人人身、财产安全的不当行为。培训期间如因乙方或学员的原因造成校方或他人人身、财产损害的，乙方应承担损害赔偿责任。`;

  const rightText = `（五）乙方及学员应当尊重校方的知识产权，不得擅自对培训过程进行录音、录像。对于校方拥有知识产权的培训材料或者课件，乙方及学员除在正常学习过程中合理使用外，不得私自复制、散发、销售，不得通过互联网进行分享、扩散和传播。
（六）未经校方同意，乙方不得擅自将本合同课程转让给第三方，或者将听课凭证转让、出借给他人使用。
（七）如学员身体健康状况有特殊情形不再适合参与培训的，乙方应及时告知校方，校方可按照相关培训管理制度处理。

第四条 培训退费
（一）乙方在培训班正式开班前15天前提出退学的，有权要求全额退费。
（二）由于乙方的原因申请提前退学的，双方同意退还乙方未消耗课时所对应的培训费余额办理退费。
（三）在办理退费时，对于已发放给乙方的培训资料的费用无法退回、已转付给第三方并无法索回的代收代支费用（包括但不限于银行手续费）合计1%，由乙方承担。
（四）乙方所报班次低于最低开班人数不能开班的，校方应退还乙方已缴付的全部费用。
（五）校方应在收到乙方书面退费申请后20（≤20）个工作日内，将相应退费款项支付给乙方。
（六）退费方式：按双方协商一致路径退回。

第五条 违约责任
（一）未经乙方同意，校方擅自将本合同约定的服务转给第三方或将学员转交给第三方机构进行培训的，乙方有权要求解除合同，要求校方退还剩余培训费并支付剩余培训费1%金额的违约金。
（二）因校方违约，双方就退费事宜书面达成一致后，校方应于20（≤20）个工作日内将各项相关费用支付给乙方，每逾期一日应按逾期金额0.001%的标准（不超过万分之六点五）向乙方支付违约金。
（三）乙方逾期未支付培训费用的，校方有权终止或中止培训服务，乙方需支付实际已培训天数的课时费，每逾期一日应按逾期金额0.001%的标准（不超过万分之六点五）向校方支付违约金。
（四）乙方擅自将本合同课程转让给第三方，或者将听课凭证转让、出借给他人使用的，校方有权拒绝为非学员提供培训服务。
（五）由于乙方的原因，无法继续接受培训服务的，校方不承担违约责任。
（六）因战争、自然灾害、传染性疾病等不可抗力致使本合同无法继续履行的，双方互不承担违约责任，受不可抗力影响的一方应及时书面通知对方，双方按照实际消耗课时结算（或协商结算）培训费用。

第六条 争议处理
本合同在履行过程中发生争议，双方可协商解决，协商不成的，双方一致同意选择以下解决方式：
1.依法向${data.city}${data.district}仲裁委员会申请仲裁。
2.依法向${data.city}${data.district}人民法院提起诉讼。

第七条 补充协议
本合同未尽事宜，由下列补充条款进行约定。补充条款与本合同其他条款不一致的，以补充条款为准。
1.
2.

第八条 生效方式
本合同自校方盖章乙方签字或双方采用合法有效的电子签名方式签署之日起生效。
合同正本连同补充条款共2页，一式2份，甲乙双方各执1份，各份具有同等法律效力。`;

  // 绘制左栏
  doc.text(leftText, colLX, yL, { width: colW, lineGap: 1.5 });
  yL = doc.y;

  // 绘制右栏
  doc.text(rightText, colRX, yR, { width: colW, lineGap: 1.5 });
  yR = doc.y;

  // 页脚
  doc
    .fontSize(7)
    .fillColor("#888")
    .text("本乐 · Beloved — 青少儿戏剧教育社区", MARGIN_L, PAGE_H - 30, { width: CONTENT_W, align: "center" });
  doc.fillColor("#000");
}
