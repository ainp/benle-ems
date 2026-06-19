/**
 * 只读量化：验证「rolling 订单大多在订单页显示 0 课时、multi-seasonal 正常」假设。
 *
 * 信号：某订单有课程项(period>0)，但【绑定该订单 orderId 的 ClassHour 总 period】= 0
 *       → 旧库把课时挪到了 order_id=NULL 的游离钱包，订单页(按 orderId 查)显示 0。
 * 按订单的季节形态分组：rolling(全部 OrderItemPeriod.season=null) vs seasonal(任一 season 有值)。
 * 同时核对：这些"订单页显示0"的学生，其课时是否仍在(该生全部 ClassHour 合计>0) → 证明只是显示归属、非丢失。
 */
import { config } from "dotenv";
config({ path: ".env.development" });
config({ path: ".env.development.local" });
import { PrismaClient } from "@prisma/client";
const rawUrl = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
const prisma = new PrismaClient({ datasourceUrl: rawUrl?.replace("postgres-claude:5432", "127.0.0.1:20432") });

// 限定双账户范围内（英文/中文戏剧）的课程订单项；rootCategory 通过 ClassHour 已经算过，这里用订单项的 course→category root 判断范围太重，
// 简化：只看「有课程项且 item.period>0」的订单，按 period.season 分形态，统计订单页课时(boundCH)是否=0。
const orders = await prisma.order.findMany({
  where: { items: { some: { courseId: { not: null } } } },
  select: {
    id: true, no: true, studentId: true,
    items: { select: { period: true, courseId: true, periods: { select: { season: true } } } },
  },
});

let rolling = { total: 0, zeroed: 0, ok: 0 };
let seasonal = { total: 0, zeroed: 0, ok: 0 };
const zeroedStudentIds = new Set();
const zeroedSamples = [];

// 一次性拿所有订单的 boundCH 合计
const chAgg = await prisma.classHour.groupBy({
  by: ["orderId"],
  where: { orderId: { not: null }, deprecated: false },
  _sum: { period: true },
});
const boundByOrder = new Map(chAgg.map((r) => [r.orderId, r._sum.period ?? 0]));

for (const o of orders) {
  const itemHours = o.items.reduce((s, it) => s + (it.period ?? 0), 0);
  if (itemHours <= 0) continue;
  // 形态：任一期 season 有值 → seasonal；全 null → rolling
  const anySeason = o.items.some((it) => it.periods.some((p) => p.season != null));
  const bucket = anySeason ? seasonal : rolling;
  bucket.total++;
  const bound = boundByOrder.get(o.id) ?? 0;
  if (bound === 0) {
    bucket.zeroed++;
    zeroedStudentIds.add(o.studentId);
    if (zeroedSamples.length < 8) zeroedSamples.push({ no: o.no, sid: o.studentId, itemHours });
  } else bucket.ok++;
}

const pct = (a, b) => (b ? ((a / b) * 100).toFixed(1) : "0") + "%";
console.log("=== 订单页课时归属（boundCH period 合计是否=0）===");
console.log(`rolling 订单(全 season=null):   总 ${rolling.total} | 订单页显示0 ${rolling.zeroed}(${pct(rolling.zeroed, rolling.total)}) | 正常 ${rolling.ok}`);
console.log(`seasonal 订单(有 season 值):    总 ${seasonal.total} | 订单页显示0 ${seasonal.zeroed}(${pct(seasonal.zeroed, seasonal.total)}) | 正常 ${seasonal.ok}`);

// 核对：这些"显示0"学生课时是否仍在
const sids = [...zeroedStudentIds];
const stuCh = await prisma.classHour.groupBy({
  by: ["studentId"],
  where: { studentId: { in: sids }, deprecated: false },
  _sum: { period: true, periodRemains: true },
});
const stillHave = stuCh.filter((r) => (r._sum.period ?? 0) > 0).length;
console.log(`\n=== 核对：${sids.length} 名"订单页显示0"学生中，账户合计课时>0 的 ${stillHave} 名（证明课时未丢、仅显示归属）===`);
console.log("样例订单：", zeroedSamples.map((s) => `${s.no}(item${s.itemHours})`).join(", "));

await prisma.$disconnect();
