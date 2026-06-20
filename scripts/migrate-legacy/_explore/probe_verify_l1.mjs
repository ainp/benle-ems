import { config } from "dotenv";
config({ path: ".env.development" });
config({ path: ".env.development.local" });
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient({ datasourceUrl: (process.env.DIRECT_URL || process.env.DATABASE_URL).replace("postgres-claude:5432", "127.0.0.1:20432") });

// 1) 全量课时缺口归零
const all = await prisma.orderItem.findMany({ where: { courseId: { not: null } }, select: { period: true, quantity: true, periods: { select: { periodHours: true } } } });
let expected = 0, actual = 0;
for (const it of all) { expected += it.period * 1; actual += it.periods.reduce((s, p) => s + p.periodHours, 0); }
// 注：period 现已是总课时，应 == Σ periodHours
console.log(`全部课程项 ${all.length}: ΣOrderItem.period=${expected} ΣperiodHours=${actual} 差=${expected - actual}（应 0）`);

// 2) 金额不变量：每项 Σ(period.tuition+textbookPaid) == payPrice（仅课程项有期）
const items = await prisma.orderItem.findMany({ where: { courseId: { not: null } }, select: { id: true, payPrice: true, periods: { select: { tuition: true, textbookPaid: true } } } });
let bad = 0;
for (const it of items) { const sum = it.periods.reduce((s, p) => s + p.tuition + p.textbookPaid, 0); if (sum !== it.payPrice && it.periods.length === 1) bad++; }
console.log(`金额不变量 tuition+textbookPaid==payPrice（单期项）违反: ${bad}（应 0）`);

// 3) 林煜俊秋季项明细
const o = await prisma.order.findFirst({ where: { no: "o202606172119571" }, select: { items: { select: { period: true, quantity: true, originalPrice: true, payPrice: true, periods: { select: { periodHours: true, tuitionOriginal: true, tuitionDiscount: true, tuition: true, textbookPaid: true, textbookOriginalPrice: true } } } } } });
const it = o.items[0], p = it.periods[0];
console.log(`\n林煜俊秋季: OrderItem period=${it.period} qty=${it.quantity} originalPrice=${it.originalPrice}(¥${it.originalPrice / 100}) payPrice=${it.payPrice}(¥${it.payPrice / 100})`);
console.log(`  期: periodHours=${p.periodHours} tuitionOriginal=${p.tuitionOriginal}(¥${p.tuitionOriginal / 100}) tuitionDiscount=${p.tuitionDiscount}(¥${p.tuitionDiscount / 100}) tuition=${p.tuition}(¥${p.tuition / 100}) textbookPaid=${p.textbookPaid} textbookOriginal=${p.textbookOriginalPrice}`);
console.log(`  期望: originalPrice=779600 periodHours=80 tuitionOriginal=739600 tuition=670000 textbookPaid=40000`);
await prisma.$disconnect();
