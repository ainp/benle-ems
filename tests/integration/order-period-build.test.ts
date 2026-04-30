/**
 * buildCourseItems 期数校验 + DiscountPolicy 边界（type=2 特殊定价 / scope=1 仅年报）
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import { calculatePrice } from "@/services/order-price.service";

const TAG = `int_opb_${Date.now().toString(36)}`;
let categoryId: string;
let campusId: string;
let studentId: string;
let courseId: string;
let textbookId: string;
let yearSkuId: string;     // 4 期 120 课时
let seasonSkuId: string;   // 1 期 30 课时（非年报）
const policyIds: string[] = [];

beforeAll(async () => {
  const cat = await prisma.courseCategory.findFirst({ where: { deletedAt: null } });
  const camp = await prisma.campus.findFirst();
  if (!cat || !camp) throw new Error("缺 cat/campus");
  categoryId = cat.id; campusId = camp.id;

  const stu = await prisma.student.create({ data: { name: `[${TAG}] s`, gender: 1, mobile: `13${Date.now().toString().slice(-9)}`, campusId } });
  studentId = stu.id;
  const tb = await prisma.goods.create({ data: { name: `[${TAG}] tb`, categoryType: "material", price: 10000, status: 1 } });
  textbookId = tb.id;
  const course = await prisma.course.create({ data: { name: `[${TAG}] c`, categoryId, status: 1 } });
  courseId = course.id;

  // 年报 SKU：4 期×30=120 课时
  const yearSku = await prisma.courseSku.create({
    data: {
      courseId, name: `[${TAG}] 年报`, price: 160000, period: 120, kind: "normal",
      periodTemplates: {
        create: [
          { seqNo: 1, allowedSeasons: "spring", periodHours: 30, tuition: 30000, textbookGoodsId: tb.id, textbookPrice: 10000 },
          { seqNo: 2, allowedSeasons: "summer", periodHours: 30, tuition: 30000, textbookGoodsId: tb.id, textbookPrice: 10000 },
          { seqNo: 3, allowedSeasons: "autumn", periodHours: 30, tuition: 30000, textbookGoodsId: tb.id, textbookPrice: 10000 },
          { seqNo: 4, allowedSeasons: "winter", periodHours: 30, tuition: 30000, textbookGoodsId: tb.id, textbookPrice: 10000 },
        ],
      },
    },
  });
  yearSkuId = yearSku.id;

  // 单季 SKU：1 期 30 课时
  const seasonSku = await prisma.courseSku.create({
    data: {
      courseId, name: `[${TAG}] 单春`, price: 40000, period: 30, kind: "normal",
      periodTemplates: {
        create: [
          { seqNo: 1, allowedSeasons: "spring,autumn", periodHours: 30, tuition: 30000, textbookGoodsId: tb.id, textbookPrice: 10000 },
        ],
      },
    },
  });
  seasonSkuId = seasonSku.id;
});

afterAll(async () => {
  if (policyIds.length > 0) await prisma.discountPolicy.deleteMany({ where: { id: { in: policyIds } } });
  await prisma.courseSku.deleteMany({ where: { courseId } });
  await prisma.course.deleteMany({ where: { id: courseId } });
  await prisma.goods.deleteMany({ where: { id: textbookId } });
  await prisma.student.deleteMany({ where: { id: studentId } });
  await prisma.$disconnect();
});

const Y_PERIODS_4 = [
  { seqNo: 1, season: "spring", seasonYear: 2026, classId: null },
  { seqNo: 2, season: "summer", seasonYear: 2026, classId: null },
  { seqNo: 3, season: "autumn", seasonYear: 2026, classId: null },
  { seqNo: 4, season: "winter", seasonYear: 2026, classId: null },
] as const;

describe("buildCourseItems 期数 / 季节合法性校验", () => {
  it("缺一条 period → 抛错", async () => {
    await expect(calculatePrice({
      studentId, campusId,
      items: [{ skuId: yearSkuId, quantity: 1, periods: Y_PERIODS_4.slice(0, 3) }],
      goodsItems: [], discountPolicyIds: [], discountPolicyAmounts: {}, adjustPrice: 0, depositIds: [],
    })).rejects.toThrow(/3 条/);
  });

  it("seqNo 错位 → 抛错", async () => {
    const wrong = [...Y_PERIODS_4];
    wrong[0] = { ...wrong[0], seqNo: 99 };
    await expect(calculatePrice({
      studentId, campusId,
      items: [{ skuId: yearSkuId, quantity: 1, periods: wrong }],
      goodsItems: [], discountPolicyIds: [], discountPolicyAmounts: {}, adjustPrice: 0, depositIds: [],
    })).rejects.toThrow(/期序号错位/);
  });

  it("season 不在 allowedSeasons → 抛错", async () => {
    const wrong = Y_PERIODS_4.map((p, i) => i === 0 ? { ...p, season: "winter" as const } : p);
    await expect(calculatePrice({
      studentId, campusId,
      items: [{ skuId: yearSkuId, quantity: 1, periods: wrong }],
      goodsItems: [], discountPolicyIds: [], discountPolicyAmounts: {}, adjustPrice: 0, depositIds: [],
    })).rejects.toThrow(/不在允许集合/);
  });

  it("单季 SKU 多 allowedSeasons：spring 通过", async () => {
    const r = await calculatePrice({
      studentId, campusId,
      items: [{ skuId: seasonSkuId, quantity: 1, periods: [{ seqNo: 1, season: "spring", seasonYear: 2026, classId: null }] }],
      goodsItems: [], discountPolicyIds: [], discountPolicyAmounts: {}, adjustPrice: 0, depositIds: [],
    });
    expect(r.totalPrice).toBe(40000);
  });

  it("单季 SKU 多 allowedSeasons：autumn 也可通过", async () => {
    const r = await calculatePrice({
      studentId, campusId,
      items: [{ skuId: seasonSkuId, quantity: 1, periods: [{ seqNo: 1, season: "autumn", seasonYear: 2026, classId: null }] }],
      goodsItems: [], discountPolicyIds: [], discountPolicyAmounts: {}, adjustPrice: 0, depositIds: [],
    });
    expect(r.totalPrice).toBe(40000);
  });

  it("单季 SKU 选 summer（不在 allowed）→ 抛错", async () => {
    await expect(calculatePrice({
      studentId, campusId,
      items: [{ skuId: seasonSkuId, quantity: 1, periods: [{ seqNo: 1, season: "summer", seasonYear: 2026, classId: null }] }],
      goodsItems: [], discountPolicyIds: [], discountPolicyAmounts: {}, adjustPrice: 0, depositIds: [],
    })).rejects.toThrow(/不在允许集合/);
  });
});

describe("DiscountPolicy 边界场景", () => {
  it("scope=1 仅年报：单季订单（period<160）该政策不应生效", async () => {
    const policy = await prisma.discountPolicy.create({
      data: {
        name: `[${TAG}] 仅年报300`,
        type: 1, value: 30000, scope: 1, applyTo: "tuition",
        needApproval: false, approverType: 1, status: 1, sort: 0,
      },
    });
    policyIds.push(policy.id);
    const r = await calculatePrice({
      studentId, campusId,
      items: [{ skuId: seasonSkuId, quantity: 1, periods: [{ seqNo: 1, season: "spring", seasonYear: 2026, classId: null }] }],
      goodsItems: [], discountPolicyIds: [policy.id], discountPolicyAmounts: {}, adjustPrice: 0, depositIds: [],
    });
    expect(r.discountPrice).toBe(0); // 单季订单 period=30 不满足 ≥160
    expect(r.payPrice).toBe(40000);
  });

  it("type=1 value=0 + 无 customAmount → 跳过", async () => {
    const policy = await prisma.discountPolicy.create({
      data: {
        name: `[${TAG}] 自定义金额`,
        type: 1, value: 0, scope: 0, applyTo: "tuition",
        needApproval: false, approverType: 1, status: 1, sort: 0,
      },
    });
    policyIds.push(policy.id);
    const r = await calculatePrice({
      studentId, campusId,
      items: [{ skuId: yearSkuId, quantity: 1, periods: [...Y_PERIODS_4] }],
      goodsItems: [], discountPolicyIds: [policy.id], discountPolicyAmounts: {}, adjustPrice: 0, depositIds: [],
    });
    expect(r.discountPrice).toBe(0);
  });

  it("type=1 value=0 + 提供 customAmount=15000 → 按金额应用 + 2:1 分摊", async () => {
    const policy = await prisma.discountPolicy.create({
      data: {
        name: `[${TAG}] 自定义150`,
        type: 1, value: 0, scope: 0, applyTo: "tuition",
        needApproval: false, approverType: 1, status: 1, sort: 0,
      },
    });
    policyIds.push(policy.id);
    const r = await calculatePrice({
      studentId, campusId,
      items: [{ skuId: yearSkuId, quantity: 1, periods: [...Y_PERIODS_4] }],
      goodsItems: [], discountPolicyIds: [policy.id], discountPolicyAmounts: { [policy.id]: 15000 },
      adjustPrice: 0, depositIds: [],
    });
    expect(r.discountPrice).toBe(15000);
    // 春/秋 各 5000，暑/寒 各 2500（floor 后剩余给最后一期）
    const bySeason: Record<string, number> = {};
    for (const p of r.items[0].periods) bySeason[p.season] = p.tuitionDiscount;
    expect(bySeason.spring + bySeason.autumn + bySeason.summer + bySeason.winter).toBe(15000);
    expect(bySeason.spring).toBeGreaterThan(bySeason.summer);
  });

  it("type=2 特殊定价 value=10000（每 40 课时单价）→ 120 课时按 3 倍计 30000，超出部分减免", async () => {
    const policy = await prisma.discountPolicy.create({
      data: {
        name: `[${TAG}] 特殊单季100`,
        type: 2, value: 10000, scope: 0, applyTo: "tuition",
        needApproval: false, approverType: 1, status: 1, sort: 0,
      },
    });
    policyIds.push(policy.id);
    const r = await calculatePrice({
      studentId, campusId,
      items: [{ skuId: yearSkuId, quantity: 1, periods: [...Y_PERIODS_4] }],
      goodsItems: [], discountPolicyIds: [policy.id], discountPolicyAmounts: {}, adjustPrice: 0, depositIds: [],
    });
    // yearSku.payPrice 起始 = 160000；fixedPrice = 10000 * (120/40) = 30000；减免 = 130000
    expect(r.discountPrice).toBe(130000);
    expect(r.payPrice).toBe(30000);
  });
});
