/**
 * 只读验证 A1：复刻 getOrderById 的 accountPools 计算，断言 4 类订单显示正确。
 *   方恩瞳 o202606021425511  期望 正规课 本单购买40 / 池40 / 剩38
 *   龙维燊 o202606061821521  期望 正规课 本单购买40 / 池40 / 剩40
 *   薛弈新 o202606131854371  期望 正规课(春+秋) + 假期课(暑) 两池
 *   纯历史/范围外单           期望 accountPools 空、classHours 走 legacy
 */
import { config } from "dotenv";
config({ path: ".env.development" });
config({ path: ".env.development.local" });
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient({ datasourceUrl: (process.env.DIRECT_URL ?? process.env.DATABASE_URL)?.replace("postgres-claude:5432","127.0.0.1:20432") });

const seasonToAccountType = (s) => (s === "summer" || s === "winter" ? "holiday" : "regular");
// 复刻 getDualAccountRootCategoryIds：读白名单 config，缺失兜底按名称解析英文/中文戏剧根品类
async function dualRootIds() {
  const row = await prisma.systemConfig.findUnique({ where: { key: "dual_account_root_category_ids" }, select: { value: true } });
  if (row?.value) { try { const a = JSON.parse(row.value); if (Array.isArray(a) && a.length) return a; } catch {} }
  const cats = await prisma.courseCategory.findMany({ where: { name: { in: ["英文戏剧", "中文戏剧"] }, parentId: null }, select: { id: true } });
  return cats.map((c) => c.id);
}
const DUAL = await dualRootIds();
console.log("双账户根品类ids:", DUAL);

async function poolsForOrder(no) {
  const order = await prisma.order.findFirst({
    where: { no },
    select: {
      id: true, studentId: true,
      items: { select: { course: { select: { categoryId: true, category: { select: { parentId: true } } } },
        periods: { select: { season: true, periodHours: true, refundedAt: true } } } },
      classHours: { select: { accountType: true } },
    },
  });
  if (!order) return null;
  const groups = new Map();
  for (const it of order.items) {
    const rootId = it.course ? (it.course.category?.parentId ?? it.course.categoryId) : null;
    if (!rootId || !DUAL.includes(rootId)) continue;
    for (const p of it.periods) {
      if (p.refundedAt) continue;
      const at = seasonToAccountType(p.season);
      const k = `${rootId}|${at}`;
      const g = groups.get(k) ?? { accountType: at, rootCategoryId: rootId, orderPurchased: 0 };
      g.orderPurchased += p.periodHours ?? 0;
      groups.set(k, g);
    }
  }
  const pools = [];
  for (const g of groups.values()) {
    const agg = await prisma.classHour.aggregate({
      where: { studentId: order.studentId, rootCategoryId: g.rootCategoryId, accountType: g.accountType, deprecated: false },
      _sum: { period: true, periodRemains: true },
    });
    pools.push({ accountType: g.accountType, orderPurchased: g.orderPurchased, poolPeriod: agg._sum.period ?? 0, poolPeriodRemains: agg._sum.periodRemains ?? 0 });
  }
  const legacyRows = order.classHours.filter((c) => c.accountType == null).length;
  return { pools, legacyRows };
}

let pass = 0, fail = 0;
const ck = (l, c, d = "") => { if (c) { pass++; console.log("  ✅", l); } else { fail++; console.log("  ❌", l, d); } };

// 方恩瞳
let r = await poolsForOrder("o202606021425511");
console.log("\n方恩瞳:", JSON.stringify(r));
const fang = r.pools.find((p) => p.accountType === "regular");
ck("方恩瞳 仅正规课池", r.pools.length === 1 && !!fang);
ck("方恩瞳 本单购买=40", fang?.orderPurchased === 40, `实=${fang?.orderPurchased}`);
ck("方恩瞳 池40/剩38", fang?.poolPeriod === 40 && fang?.poolPeriodRemains === 38, `实=${fang?.poolPeriod}/${fang?.poolPeriodRemains}`);

// 龙维燊
r = await poolsForOrder("o202606061821521");
console.log("龙维燊:", JSON.stringify(r));
const long = r.pools.find((p) => p.accountType === "regular");
ck("龙维燊 池40/剩40 本单40", long?.orderPurchased === 40 && long?.poolPeriod === 40 && long?.poolPeriodRemains === 40, JSON.stringify(long));

// 薛弈新（多账户）
r = await poolsForOrder("o202606131854371");
console.log("薛弈新:", JSON.stringify(r));
ck("薛弈新 含正规+假期两池", r.pools.some((p) => p.accountType === "regular") && r.pools.some((p) => p.accountType === "holiday"), JSON.stringify(r.pools));

// 纯历史/范围外单：找一个 accountPools 应为空的（item 课程 root 不在 DUAL）
const legacyOrder = await prisma.order.findFirst({
  where: { items: { some: { course: { isNot: null } } }, classHours: { some: { accountType: null } } },
  select: { no: true },
});
if (legacyOrder) {
  r = await poolsForOrder(legacyOrder.no);
  console.log("范围外单", legacyOrder.no, ":", JSON.stringify(r));
  ck(`范围外单 ${legacyOrder.no} accountPools空 + legacy行>0`, r.pools.length === 0 && r.legacyRows > 0, JSON.stringify(r));
} else console.log("  ℹ️ 无范围外(accountType=null)单样本");

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
await prisma.$disconnect();
process.exit(fail > 0 ? 1 : 0);
