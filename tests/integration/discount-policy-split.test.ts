/**
 * 集成测试：DiscountPolicy 按期分摊
 * - tuition + 2:1 权重（春秋 2 / 暑寒 1）
 * - applyTo=textbook 整批清零
 * 依赖本地 dev DB (.env.development.local DATABASE_URL)
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import { calculatePrice } from "@/services/order-price.service";

const TAG = `int_dps_${Date.now().toString(36)}`;
let categoryId: string;
let courseId: string;
let textbookId: string;
let skuId: string;
let campusId: string;
let studentId: string;
const policyIds: string[] = [];

beforeAll(async () => {
  const cat = await prisma.courseCategory.findFirst({ where: { deletedAt: null }, select: { id: true } });
  if (!cat) throw new Error("无可用课程分类，请先 seed");
  categoryId = cat.id;

  const campus = await prisma.campus.findFirst({ select: { id: true } });
  if (!campus) throw new Error("无可用校区");
  campusId = campus.id;

  const course = await prisma.course.create({ data: { name: `[${TAG}] course`, categoryId, status: 1 } });
  courseId = course.id;

  const textbook = await prisma.goods.create({
    data: { name: `[${TAG}] tb`, categoryType: "material", price: 10000, status: 1 },
  });
  textbookId = textbook.id;

  // 4 期 SKU
  const sku = await prisma.courseSku.create({
    data: {
      courseId, name: `[${TAG}] 年报`,
      price: 120000, period: 120, kind: "normal",
      periodTemplates: {
        create: [
          { seqNo: 1, allowedSeasons: "spring", periodHours: 30, tuition: 30000, textbookGoodsId: textbookId, textbookPrice: 10000 },
          { seqNo: 2, allowedSeasons: "summer", periodHours: 30, tuition: 30000, textbookGoodsId: textbookId, textbookPrice: 10000 },
          { seqNo: 3, allowedSeasons: "autumn", periodHours: 30, tuition: 30000, textbookGoodsId: textbookId, textbookPrice: 10000 },
          { seqNo: 4, allowedSeasons: "winter", periodHours: 30, tuition: 30000, textbookGoodsId: textbookId, textbookPrice: 10000 },
        ],
      },
    },
  });
  skuId = sku.id;

  // 一个临时学生
  const stu = await prisma.student.create({
    data: { name: `[${TAG}] stu`, gender: 1, mobile: `13${Date.now().toString().slice(-9)}`, campusId },
  });
  studentId = stu.id;
});

afterAll(async () => {
  await prisma.courseSkuPeriodTemplate.deleteMany({ where: { skuId } });
  await prisma.courseSku.deleteMany({ where: { id: skuId } });
  await prisma.course.deleteMany({ where: { id: courseId } });
  await prisma.goods.deleteMany({ where: { id: textbookId } });
  if (policyIds.length > 0) await prisma.discountPolicy.deleteMany({ where: { id: { in: policyIds } } });
  await prisma.student.deleteMany({ where: { id: studentId } });
  await prisma.$disconnect();
});

const FULL_PERIODS = [
  { seqNo: 1, season: "spring", seasonYear: 2026, classId: null },
  { seqNo: 2, season: "summer", seasonYear: 2026, classId: null },
  { seqNo: 3, season: "autumn", seasonYear: 2026, classId: null },
  { seqNo: 4, season: "winter", seasonYear: 2026, classId: null },
] as const;

describe("DiscountPolicy 按期分摊（calculatePrice）", () => {
  it("基础场景：4 期年报 → totalPrice = 4×30000 + 4×10000 = 160000", async () => {
    const r = await calculatePrice({
      studentId, campusId,
      items: [{ skuId, quantity: 1, periods: [...FULL_PERIODS] }],
      goodsItems: [], discountPolicyIds: [], discountPolicyAmounts: {},
      adjustPrice: 0, depositIds: [],
    });
    expect(r.totalPrice).toBe(160000);
    expect(r.payPrice).toBe(160000);
    const item = r.items[0];
    expect(item.periods).toHaveLength(4);
    expect(item.periods.every((p) => p.tuition === 30000)).toBe(true);
    expect(item.periods.every((p) => p.textbookPaid === 10000)).toBe(true);
  });

  it("学费政策（applyTo=tuition, 减免 600 元）按 2:1 权重分摊到 4 期", async () => {
    const policy = await prisma.discountPolicy.create({
      data: {
        name: `[${TAG}] tuition减免`,
        type: 1, value: 60000, scope: 0, applyTo: "tuition",
        needApproval: false, approverType: 1, status: 1, sort: 0,
      },
    });
    policyIds.push(policy.id);

    const r = await calculatePrice({
      studentId, campusId,
      items: [{ skuId, quantity: 1, periods: [...FULL_PERIODS] }],
      goodsItems: [],
      discountPolicyIds: [policy.id], discountPolicyAmounts: {},
      adjustPrice: 0, depositIds: [],
    });

    const periods = r.items[0].periods;
    const bySeason: Record<string, number> = {};
    for (const p of periods) bySeason[p.season] = p.tuitionDiscount;

    // 总权重：spring 2 + autumn 2 + summer 1 + winter 1 = 6；总减免 60000
    // 春/秋 各 60000 × 2/6 = 20000；暑/寒 各 60000 × 1/6 = 10000
    expect(bySeason.spring).toBe(20000);
    expect(bySeason.autumn).toBe(20000);
    expect(bySeason.summer).toBe(10000);
    expect(bySeason.winter).toBe(10000);
    expect(periods.reduce((s, p) => s + p.tuitionDiscount, 0)).toBe(60000);

    // 教材应不动
    expect(periods.every((p) => p.textbookPaid === 10000)).toBe(true);
  });

  it("教材政策（applyTo=textbook，二胎年报）→ 所有期 textbookPaid=0", async () => {
    const policy = await prisma.discountPolicy.create({
      data: {
        name: `[${TAG}] 二胎免教材`,
        type: 1, value: 0, scope: 0, applyTo: "textbook",
        needApproval: false, approverType: 1, status: 1, sort: 0,
      },
    });
    policyIds.push(policy.id);

    const r = await calculatePrice({
      studentId, campusId,
      items: [{ skuId, quantity: 1, periods: [...FULL_PERIODS] }],
      goodsItems: [],
      discountPolicyIds: [policy.id], discountPolicyAmounts: {},
      adjustPrice: 0, depositIds: [],
    });
    const periods = r.items[0].periods;
    expect(periods.every((p) => p.textbookPaid === 0)).toBe(true);
    // discountPrice 应为 4×10000 = 40000
    expect(r.discountPrice).toBe(40000);
    // 学费不动
    expect(periods.every((p) => p.tuition === 30000 && p.tuitionDiscount === 0)).toBe(true);
  });

  it("边界：余数应给最后一期（无浮点漂移）", async () => {
    const policy = await prisma.discountPolicy.create({
      data: {
        name: `[${TAG}] 学费减免奇数`,
        type: 1, value: 1001, scope: 0, applyTo: "tuition",
        needApproval: false, approverType: 1, status: 1, sort: 0,
      },
    });
    policyIds.push(policy.id);
    const r = await calculatePrice({
      studentId, campusId,
      items: [{ skuId, quantity: 1, periods: [...FULL_PERIODS] }],
      goodsItems: [],
      discountPolicyIds: [policy.id], discountPolicyAmounts: {},
      adjustPrice: 0, depositIds: [],
    });
    const total = r.items[0].periods.reduce((s, p) => s + p.tuitionDiscount, 0);
    expect(total).toBe(1001); // 不丢 1 分钱
  });
});
