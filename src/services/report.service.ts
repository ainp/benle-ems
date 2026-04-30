import { prisma } from "@/lib/prisma";
import * as Balance from "./class-hour-balance.service";

/** 获取数据概览统计 */
export async function getDashboardStats(campusId?: string) {
  const campusFilter = campusId ? { campusId } : {};

  const [
    leadCount,
    studentCount,
    orderCount,
    paidOrderStats,
    classCount,
    scheduleCount,
    attendanceCount,
    classHourStats,
    refundStats,
    depositRevenueStats,
  ] = await Promise.all([
    // 线索总数
    prisma.lead.count({ where: { ...campusFilter, deletedAt: null } }),
    // 学生总数
    prisma.student.count({ where: { ...campusFilter, deletedAt: null } }),
    // 订单总数
    prisma.order.count({ where: { ...campusFilter, deletedAt: null } }),
    // 已支付订单统计（金额汇总）
    prisma.order.aggregate({
      where: { ...campusFilter, deletedAt: null, status: { in: [10, 20] } },
      _sum: { payPrice: true },
      _count: true,
    }),
    // 班级总数
    prisma.class.count({ where: { ...campusFilter, deletedAt: null } }),
    // 排课总数
    prisma.schedule.count({ where: { ...campusFilter, deletedAt: null } }),
    // 考勤总数
    prisma.attendance.count(),
    // 课时统计
    prisma.classHour.aggregate({
      where: { ...campusFilter, deprecated: false },
      _sum: { period: true, periodRemains: true, tuition: true, tuitionRemains: true },
    }),
    // 退款统计
    prisma.refund.aggregate({
      where: { status: 10 },
      _sum: { refundPrice: true },
      _count: true,
    }),
    // 定金收入统计（已支付的定金支付单）
    prisma.payment.aggregate({
      where: {
        bizType: "deposit",
        status: 10,
        ...(campusId ? { deposit: { campusId } } : {}),
      },
      _sum: { price: true },
      _count: true,
    }),
  ]);

  // 收入构成（预收入 / 真实收入 / 教材收入）
  const [deferredRevenue, earnedRevenue, goodsRevenue] = await Promise.all([
    Balance.getDeferredRevenue(prisma, { campusId }),
    Balance.getEarnedRevenue(prisma, { campusId }),
    Balance.getGoodsRevenue(prisma, { campusId }),
  ]);

  return {
    // 销售
    leadCount,
    studentCount,
    orderCount,
    paidOrderCount: paidOrderStats._count,
    totalRevenue: paidOrderStats._sum.payPrice ?? 0,
    // 教务
    classCount,
    scheduleCount,
    attendanceCount,
    totalPeriod: classHourStats._sum.period ?? 0,
    periodRemains: classHourStats._sum.periodRemains ?? 0,
    totalTuition: classHourStats._sum.tuition ?? 0,
    tuitionRemains: classHourStats._sum.tuitionRemains ?? 0,
    // 财务
    refundCount: refundStats._count,
    refundAmount: refundStats._sum.refundPrice ?? 0,
    // 定金收入
    depositRevenueCount: depositRevenueStats._count,
    depositRevenue: depositRevenueStats._sum.price ?? 0,
    // 收入构成
    deferredRevenue,      // 预收入：未消耗的课时费
    earnedRevenue,        // 真实收入：已通过考勤消耗的课时费
    goodsRevenue,         // 教材收入：订单中非课程项（收款即确认）
    confirmedRevenue: earnedRevenue + goodsRevenue, // 合计已确认收入
  };
}

/** 获取线索跟进阶段分布 */
export async function getLeadFunnelStats(campusId?: string) {
  const campusFilter = campusId ? { campusId } : {};
  const results = await prisma.lead.groupBy({
    by: ["followUpProgress"],
    where: { ...campusFilter, deletedAt: null },
    _count: true,
  });
  return results.map((r) => ({
    stage: r.followUpProgress,
    count: r._count,
  }));
}

/** 获取订单状态分布 */
export async function getOrderStatusStats(campusId?: string) {
  const campusFilter = campusId ? { campusId } : {};
  const results = await prisma.order.groupBy({
    by: ["status"],
    where: { ...campusFilter, deletedAt: null },
    _count: true,
    _sum: { payPrice: true },
  });
  return results.map((r) => ({
    status: r.status,
    count: r._count,
    totalAmount: r._sum.payPrice ?? 0,
  }));
}

/** 获取考勤状态分布 */
export async function getAttendanceStats(_campusId?: string) {
  // 考勤无直接 campusId，通过 schedule 关联
  const results = await prisma.attendance.groupBy({
    by: ["status"],
    _count: true,
  });
  return results.map((r) => ({
    status: r.status,
    count: r._count,
  }));
}

/** 获取补课统计 */
export async function getRemedialStats(campusId?: string) {
  const where = campusId
    ? { attendance: { schedule: { campusId } } }
    : {};

  const results = await prisma.remedial.groupBy({
    by: ["status"],
    where,
    _count: true,
  });

  let total = 0, pending = 0, completed = 0, cancelled = 0;
  for (const r of results) {
    total += r._count;
    if (r.status === 0) pending = r._count;
    else if (r.status === 1) completed = r._count;
    else if (r.status === 2) cancelled = r._count;
  }

  const completionRate = total > 0 ? Math.round((completed / total) * 100) : 0;

  return { total, pending, completed, cancelled, completionRate };
}
