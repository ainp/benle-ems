/**
 * 只读：Layer 2 影响面。对比每个学生在双账户范围(英文/中文戏剧)内：
 *   订单权威购买课时 Σ OrderItemPeriod.periodHours(非退期)  vs  账户池 Σ ClassHour.period
 * 并测：游离钱包(orderId=null)规模(重复计风险)、差异方向、是否集中在 qty>1 学生。
 */
import { config } from "dotenv";
config({ path: ".env.development" });
config({ path: ".env.development.local" });
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient({ datasourceUrl: (process.env.DIRECT_URL || process.env.DATABASE_URL).replace("postgres-claude:5432", "127.0.0.1:20432") });

// 双账户 root（DB 操作集 = ClassHour 中 accountType 非空的 rootCategoryId）
const dualRoots = new Set((await prisma.classHour.findMany({ where: { accountType: { not: null }, rootCategoryId: { not: null } }, select: { rootCategoryId: true }, distinct: ["rootCategoryId"] })).map(r => r.rootCategoryId));
console.log(`双账户 root 品类: ${dualRoots.size} 个`);

const seasonToAcct = (s) => (s === "summer" || s === "winter") ? "holiday" : "regular"; // spring/autumn/null→regular

// 购买侧：periods join orderItem→order(studentId)+course.category
const periods = await prisma.orderItemPeriod.findMany({
  where: { refundedAt: null },
  select: {
    periodHours: true, consumedHours: true, season: true,
    orderItem: { select: { order: { select: { studentId: true, status: true } }, course: { select: { categoryId: true, category: { select: { parentId: true } } } } } },
  },
});
const purchased = new Map(); // studentId|root|acct → {hours, consumed}
for (const p of periods) {
  const oi = p.orderItem; if (!oi.course || !oi.order.studentId) continue;
  const root = oi.course.category?.parentId ?? oi.course.categoryId;
  if (!dualRoots.has(root)) continue;
  const key = `${oi.order.studentId}|${root}|${seasonToAcct(p.season)}`;
  const g = purchased.get(key) ?? { hours: 0, consumed: 0 }; g.hours += p.periodHours; g.consumed += p.consumedHours; purchased.set(key, g);
}

// 账户池侧
const chs = await prisma.classHour.findMany({ where: { accountType: { not: null }, deprecated: false }, select: { studentId: true, rootCategoryId: true, accountType: true, period: true, periodRemains: true, orderId: true } });
const pool = new Map();
let floatingHours = 0, floatingRows = 0;
const floatingStudents = new Set();
for (const c of chs) {
  const key = `${c.studentId}|${c.rootCategoryId}|${c.accountType}`;
  const g = pool.get(key) ?? { period: 0, remains: 0 }; g.period += c.period; g.remains += c.periodRemains; pool.set(key, g);
  if (!c.orderId) { floatingHours += c.period; floatingRows++; floatingStudents.add(c.studentId); }
}

// 对比（按学生聚合差异）
const allKeys = new Set([...purchased.keys(), ...pool.keys()]);
let gapUnder = 0, gapOver = 0, gapZero = 0, totalUnder = 0, totalOver = 0;
const underStudents = new Set();
for (const k of allKeys) {
  const buy = purchased.get(k)?.hours ?? 0;
  const have = pool.get(k)?.period ?? 0;
  if (have < buy) { gapUnder++; totalUnder += buy - have; underStudents.add(k.split("|")[0]); }
  else if (have > buy) { gapOver++; totalOver += have - buy; }
  else gapZero++;
}
console.log(`\n账户(学生×root×acct)对比:`);
console.log(`  池<购买(少): ${gapUnder} 个账户, 缺 ${totalUnder} 课时, 涉 ${underStudents.size} 学生`);
console.log(`  池>购买(多): ${gapOver} 个账户, 多 ${totalOver} 课时`);
console.log(`  完全一致: ${gapZero}`);
console.log(`\n游离钱包(orderId=null, 双账户): ${floatingRows} 条, ${floatingHours} 课时, 涉 ${floatingStudents.size} 学生 ← 重建账户池若按订单加会与之重复计`);

// 林煜俊
const lyj = await prisma.order.findFirst({ where: { no: "o202606172119571" }, select: { studentId: true } });
console.log(`\n林煜俊(studentId=${lyj.studentId}):`);
for (const k of allKeys) if (k.startsWith(lyj.studentId + "|")) {
  const buy = purchased.get(k) ?? { hours: 0, consumed: 0 }; const have = pool.get(k) ?? { period: 0, remains: 0 };
  console.log(`  ${k.split("|").slice(1).join("/")}: 购买${buy.hours}(已消耗${buy.consumed}→应剩${buy.hours - buy.consumed}) | 池 ${have.period}/${have.remains}`);
}
await prisma.$disconnect();
