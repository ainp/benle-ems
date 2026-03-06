import { prisma } from "@/lib/prisma";
import type {
  CreateOrderInput,
  UpdateOrderInput,
  OrderQueryInput,
  PriceCalcInput,
} from "@/schemas/order";

// ========== 订单号生成 ==========

/** 生成唯一订单号：O + 年月日 + 6位序号 */
function generateOrderNo(): string {
  const d = new Date();
  const date = [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("");
  const seq = String(Math.floor(Math.random() * 999999)).padStart(6, "0");
  return `O${date}${seq}`;
}

// ========== 价格计算引擎 ==========

interface PriceCalcItem {
  skuId: string;
  courseId: string;
  courseName: string;
  skuName: string | null;
  period: number;
  seasonTag: string | null;
  originalPrice: number; // 单价 × 数量（分）
  combinationPrice: number;
  couponPrice: number;
  promotionCodePrice: number;
  adjustPrice: number;
  payPrice: number;
}

interface DiscountLogEntry {
  discountType: number; // 1=组合 2=券 3=码 4=调价
  discountName: string;
  discountId: string | null;
  beforePrice: number;
  discountPrice: number;
  afterPrice: number;
}

export interface PriceCalcResult {
  items: PriceCalcItem[];
  totalPrice: number;
  discountPrice: number;
  adjustPrice: number;
  walletPrice: number;
  payPrice: number;
  discountLogs: DiscountLogEntry[];
}

/**
 * 价格计算引擎
 *
 * 计算顺序：组合优惠 → 优惠券 → 优惠码 → 调价 → 钱包抵扣
 * 最终价格 ≥ 0
 */
export async function calculatePrice(
  input: PriceCalcInput
): Promise<PriceCalcResult> {
  const { items: inputItems, studentId, campusId } = input;
  const discountLogs: DiscountLogEntry[] = [];

  // 1. 查询 SKU 信息
  const skuIds = inputItems.map((i) => i.skuId);
  const skus = await prisma.courseSku.findMany({
    where: { id: { in: skuIds } },
    include: {
      course: { select: { id: true, name: true, seasonTag: true } },
    },
  });

  const skuMap = new Map(skus.map((s) => [s.id, s]));

  // 构建项目列表
  const calcItems: PriceCalcItem[] = inputItems.map((item) => {
    const sku = skuMap.get(item.skuId);
    if (!sku) throw new Error(`课时规格 ${item.skuId} 不存在`);
    const originalPrice = sku.price * item.quantity;
    return {
      skuId: sku.id,
      courseId: sku.course.id,
      courseName: sku.course.name,
      skuName: sku.name,
      period: sku.period * item.quantity,
      seasonTag: sku.course.seasonTag,
      originalPrice,
      combinationPrice: 0,
      couponPrice: 0,
      promotionCodePrice: 0,
      adjustPrice: 0,
      payPrice: originalPrice,
    };
  });

  const totalPrice = calcItems.reduce((s, i) => s + i.originalPrice, 0);
  let currentPrice = totalPrice;

  // 2. 组合优惠
  if (input.combinationId) {
    const combo = await prisma.combination.findUnique({
      where: { id: input.combinationId, deletedAt: null, status: 1 },
      include: { skus: true },
    });
    if (combo) {
      // 检查有效期
      const now = new Date();
      const inRange =
        (!combo.startTime || now >= combo.startTime) &&
        (!combo.endTime || now <= combo.endTime);

      if (inRange) {
        const comboSkuMap = new Map(
          combo.skus.map((cs) => [cs.skuId, cs.combinationPrice])
        );
        let comboDiscount = 0;

        for (const item of calcItems) {
          const comboPrice = comboSkuMap.get(item.skuId);
          if (comboPrice !== undefined) {
            // 组合价替换原价，差额为优惠
            const discount = item.originalPrice - comboPrice;
            if (discount > 0) {
              item.combinationPrice = discount;
              item.payPrice -= discount;
              comboDiscount += discount;
            }
          }
        }

        if (comboDiscount > 0) {
          discountLogs.push({
            discountType: 1,
            discountName: combo.name,
            discountId: combo.id,
            beforePrice: currentPrice,
            discountPrice: comboDiscount,
            afterPrice: currentPrice - comboDiscount,
          });
          currentPrice -= comboDiscount;
        }
      }
    }
  }

  // 3. 优惠券
  if (input.couponIds && input.couponIds.length > 0) {
    const coupons = await prisma.coupon.findMany({
      where: {
        id: { in: input.couponIds },
        studentId,
        status: 1, // 待使用
      },
    });

    for (const coupon of coupons) {
      // 检查有效期
      const now = new Date();
      if (coupon.endDate && now > coupon.endDate) continue;
      if (coupon.startDate && now < coupon.startDate) continue;

      // 检查门槛
      if (coupon.fullAmount > 0 && currentPrice < coupon.fullAmount) continue;

      let discount = 0;

      if (coupon.concessionType === 1) {
        // 满减
        discount = Math.min(coupon.deductAmount, currentPrice);
      } else if (coupon.concessionType === 2 && coupon.discount) {
        // 折扣
        discount = Math.round(currentPrice * (1 - coupon.discount));
      }

      if (discount > 0) {
        // 按比例分摊到各项
        const ratio = discount / currentPrice;
        for (const item of calcItems) {
          const itemDiscount = Math.round(item.payPrice * ratio);
          item.couponPrice += itemDiscount;
          item.payPrice -= itemDiscount;
        }

        discountLogs.push({
          discountType: 2,
          discountName: coupon.name,
          discountId: coupon.id,
          beforePrice: currentPrice,
          discountPrice: discount,
          afterPrice: currentPrice - discount,
        });
        currentPrice -= discount;
      }
    }
  }

  // 4. 优惠码
  if (input.promotionCode) {
    const code = await prisma.promotionCode.findUnique({
      where: { code: input.promotionCode, status: 1 },
    });

    if (code) {
      // 检查有效期
      const now = new Date();
      const valid = !code.endDate || now <= code.endDate;
      // 检查校区
      const campusOk = !code.campusId || code.campusId === campusId;

      if (valid && campusOk) {
        // 检查门槛
        if (code.fullAmount === 0 || currentPrice >= code.fullAmount) {
          let discount = 0;

          if (code.concessionType === 1) {
            discount = Math.min(code.deductAmount, currentPrice);
          } else if (code.discount) {
            discount = Math.round(currentPrice * (1 - code.discount));
          }

          if (discount > 0) {
            const ratio = discount / currentPrice;
            for (const item of calcItems) {
              const itemDiscount = Math.round(item.payPrice * ratio);
              item.promotionCodePrice += itemDiscount;
              item.payPrice -= itemDiscount;
            }

            discountLogs.push({
              discountType: 3,
              discountName: `优惠码 ${code.code}`,
              discountId: code.id,
              beforePrice: currentPrice,
              discountPrice: discount,
              afterPrice: currentPrice - discount,
            });
            currentPrice -= discount;
          }
        }
      }
    }
  }

  // 5. 手工调价
  const adjustPrice = input.adjustPrice || 0;
  if (adjustPrice !== 0) {
    // 调价按比例分摊
    if (currentPrice > 0) {
      const ratio = adjustPrice / currentPrice;
      for (const item of calcItems) {
        const itemAdjust = Math.round(item.payPrice * ratio);
        item.adjustPrice = itemAdjust;
        item.payPrice += itemAdjust; // adjustPrice 为负=减价
      }
    }

    discountLogs.push({
      discountType: 4,
      discountName: adjustPrice < 0 ? "手工减价" : "手工加价",
      discountId: null,
      beforePrice: currentPrice,
      discountPrice: Math.abs(adjustPrice),
      afterPrice: Math.max(0, currentPrice + adjustPrice),
    });
    currentPrice = Math.max(0, currentPrice + adjustPrice);
  }

  // 6. 钱包抵扣
  let walletPrice = 0;
  if (input.walletDeduct > 0) {
    // 查询钱包余额
    const wallet = await prisma.wallet.findFirst({
      where: { studentId, campusId },
    });
    const balance = wallet?.balance ?? 0;
    walletPrice = Math.min(input.walletDeduct, balance, currentPrice);
    currentPrice -= walletPrice;
  }

  // 确保每项 payPrice ≥ 0
  for (const item of calcItems) {
    item.payPrice = Math.max(0, item.payPrice);
  }

  const totalDiscount =
    discountLogs.reduce((s, l) => s + l.discountPrice, 0) -
    (adjustPrice > 0 ? adjustPrice : 0); // 加价不算折扣

  return {
    items: calcItems,
    totalPrice,
    discountPrice: totalDiscount > 0 ? totalDiscount : 0,
    adjustPrice,
    walletPrice,
    payPrice: Math.max(0, currentPrice),
    discountLogs,
  };
}

// ========== 订单 CRUD ==========

/** 创建订单（事务：订单 + 订单项 + 优惠日志 + 课时记录 + Ledger） */
export async function createOrder(input: CreateOrderInput) {
  // 先计算价格
  const priceResult = await calculatePrice({
    items: input.items,
    studentId: input.studentId,
    campusId: input.campusId,
    combinationId: input.combinationId,
    couponIds: input.couponIds,
    promotionCode: input.promotionCode,
    adjustPrice: input.adjustPrice,
    walletDeduct: input.walletDeduct,
  });

  const orderNo = generateOrderNo();

  return prisma.$transaction(async (tx) => {
    // 1. 创建订单
    const order = await tx.order.create({
      data: {
        no: orderNo,
        studentId: input.studentId,
        campusId: input.campusId,
        leadId: input.leadId,
        sellerId: input.sellerId,
        totalPrice: priceResult.totalPrice,
        discountPrice: priceResult.discountPrice,
        adjustPrice: priceResult.adjustPrice,
        walletPrice: priceResult.walletPrice,
        payPrice: priceResult.payPrice,
        remark: input.remark,
        status: 0, // 待支付
      },
    });

    // 2. 创建订单项
    for (const item of priceResult.items) {
      await tx.orderItem.create({
        data: {
          orderId: order.id,
          courseId: item.courseId,
          skuId: item.skuId,
          courseName: item.courseName,
          skuName: item.skuName,
          period: item.period,
          seasonTag: item.seasonTag,
          originalPrice: item.originalPrice,
          combinationPrice: item.combinationPrice,
          couponPrice: item.couponPrice,
          promotionCodePrice: item.promotionCodePrice,
          adjustPrice: item.adjustPrice,
          payPrice: item.payPrice,
        },
      });
    }

    // 3. 记录优惠日志
    for (const log of priceResult.discountLogs) {
      await tx.discountLog.create({
        data: {
          orderId: order.id,
          ...log,
        },
      });
    }

    // 4. 标记优惠券已使用
    if (input.couponIds && input.couponIds.length > 0) {
      await tx.coupon.updateMany({
        where: { id: { in: input.couponIds } },
        data: {
          status: 2,
          orderId: order.id,
          dealTime: new Date(),
        },
      });
    }

    // 5. 标记优惠码已使用
    if (input.promotionCode) {
      await tx.promotionCode.updateMany({
        where: { code: input.promotionCode, status: 1 },
        data: {
          status: 2,
          orderId: order.id,
          studentId: input.studentId,
          dealTime: new Date(),
        },
      });
    }

    return order;
  });
}

/** 确认支付（生成课时记录 + Ledger） */
export async function confirmPayment(orderId: string) {
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: { items: true },
    });

    if (!order) throw new Error("订单不存在");
    if (order.status !== 0) throw new Error("订单状态不允许确认支付");

    // 更新订单状态
    await tx.order.update({
      where: { id: orderId },
      data: { status: 10, payTime: new Date() },
    });

    // 为每个订单项生成课时记录
    for (const item of order.items) {
      // 查询课程获取分类
      const course = await tx.course.findUnique({
        where: { id: item.courseId },
        select: { categoryId: true },
      });

      // 查询根分类
      let rootCategoryId = course?.categoryId;
      if (rootCategoryId) {
        const cat = await tx.courseCategory.findUnique({
          where: { id: rootCategoryId },
          select: { parentId: true },
        });
        if (cat?.parentId) rootCategoryId = cat.parentId;
      }

      const unitPrice =
        item.period > 0 ? Math.round(item.payPrice / item.period) : 0;

      const classHour = await tx.classHour.create({
        data: {
          studentId: order.studentId,
          campusId: order.campusId,
          leadId: order.leadId,
          orderId: order.id,
          courseId: item.courseId,
          rootCategoryId,
          seasonTag: item.seasonTag,
          periodType: 1, // 正价
          period: item.period,
          periodRemains: item.period,
          tuition: item.payPrice,
          tuitionRemains: item.payPrice,
          unitPrice,
        },
      });

      // 写入 Ledger
      await tx.classHourLedger.create({
        data: {
          classHourId: classHour.id,
          entryType: "PURCHASE",
          delta: item.period,
          balanceAfter: item.period,
          sourceType: "order",
          sourceId: order.id,
          description: `购课：${item.courseName} ${item.period}课时`,
        },
      });
    }

    // 钱包扣款
    if (order.walletPrice > 0) {
      await tx.wallet.updateMany({
        where: { studentId: order.studentId, campusId: order.campusId },
        data: {
          balance: { decrement: order.walletPrice },
          totalExpense: { increment: order.walletPrice },
        },
      });
    }

    return { success: true };
  });
}

/** 查询订单列表 */
export async function queryOrders(input: OrderQueryInput) {
  const { campusId, studentId, status, keyword, startDate, endDate, page, pageSize, sellerId } =
    input;
  const skip = (page - 1) * pageSize;

  const where: Record<string, unknown> = { deletedAt: null };
  if (campusId) where.campusId = campusId;
  if (studentId) where.studentId = studentId;
  if (status !== undefined) where.status = status;
  if (sellerId) where.sellerId = sellerId;
  if (startDate || endDate) {
    where.createdAt = {
      ...(startDate && { gte: new Date(startDate) }),
      ...(endDate && { lte: new Date(endDate + "T23:59:59") }),
    };
  }
  if (keyword) {
    where.OR = [
      { no: { contains: keyword, mode: "insensitive" } },
      { student: { name: { contains: keyword, mode: "insensitive" } } },
    ];
  }

  const [data, total] = await Promise.all([
    prisma.order.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        student: { select: { id: true, name: true } },
        campus: { select: { id: true, name: true } },
        seller: { select: { id: true, nickname: true } },
        items: {
          select: {
            id: true,
            courseName: true,
            skuName: true,
            period: true,
            originalPrice: true,
            payPrice: true,
          },
        },
        _count: { select: { agreements: true } },
      },
    }),
    prisma.order.count({ where }),
  ]);

  return { data, total, page, pageSize };
}

/** 获取订单详情 */
export async function getOrderById(id: string) {
  return prisma.order.findUnique({
    where: { id, deletedAt: null },
    include: {
      student: { select: { id: true, name: true, mobile: true } },
      campus: { select: { id: true, name: true } },
      seller: { select: { id: true, nickname: true } },
      items: true,
      agreements: true,
      discountLogs: { orderBy: { createdAt: "asc" } },
      classHours: {
        select: {
          id: true,
          period: true,
          periodRemains: true,
          tuition: true,
          tuitionRemains: true,
        },
      },
    },
  });
}

/** 更新订单 */
export async function updateOrder(id: string, input: UpdateOrderInput) {
  return prisma.order.update({
    where: { id },
    data: input,
  });
}

/** 取消订单 */
export async function cancelOrder(id: string) {
  const order = await prisma.order.findUnique({ where: { id } });
  if (!order) throw new Error("订单不存在");
  if (order.status === 10) throw new Error("已支付订单不能直接取消，请走退款流程");

  return prisma.$transaction(async (tx) => {
    // 恢复优惠券
    await tx.coupon.updateMany({
      where: { orderId: id },
      data: { status: 1, orderId: null, dealTime: null },
    });
    // 恢复优惠码
    await tx.promotionCode.updateMany({
      where: { orderId: id },
      data: { status: 1, orderId: null, studentId: null, dealTime: null },
    });
    // 更新订单状态
    return tx.order.update({
      where: { id },
      data: { status: 30 },
    });
  });
}

/** 删除订单（软删除，仅允许取消状态） */
export async function deleteOrder(id: string) {
  const order = await prisma.order.findUnique({ where: { id } });
  if (!order) throw new Error("订单不存在");
  if (order.status === 10) throw new Error("已支付订单不允许删除");

  return prisma.order.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}
