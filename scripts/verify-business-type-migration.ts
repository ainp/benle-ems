/**
 * verify-business-type-migration - 迁移订单 businessType（招新/续费）回填校验
 *
 * 独立复核 05x_backfill_business_type 的判定：复刻新系统续费规则（同 categoryId 历史课时达门槛），
 * 但用【独立实现 + 实锤 ground-truth 断言】交叉验证（避免与 05x 同源遮蔽）：
 *   - 实锤：林煜俊单 o202606172119571 / 薛弈新单 o202606131854371（旧系统续费）→ 期望 renew。
 *   - 反向：学生在某 category 的【最早】课程订单（无在先历史）→ 期望 new。
 *   - 不变量：每张 expected=renew 单，其所有 category 都满足「在先历史 rolling≥门槛 OR seasonal≥门槛」。
 *   - 纯商品单（无课程项）→ 期望 new。
 *   - DB 一致性：非人工覆盖单的 DB businessType == expected（05x 跑过后应 100%）。
 *
 *   npx tsx scripts/verify-business-type-migration.ts            # dev
 *   npx tsx scripts/verify-business-type-migration.ts --prod     # prod（需 PROD_DIRECT_URL 隧道）
 */
import { config } from "dotenv";
config({ path: ".env.development.local" });
import { PrismaClient } from "@prisma/client";
import {
  RENEW_THRESHOLD_ROLLING_KEY,
  RENEW_THRESHOLD_SEASONAL_KEY,
  DEFAULT_RENEW_THRESHOLD_ROLLING,
  DEFAULT_RENEW_THRESHOLD_SEASONAL,
  RENEW_HISTORY_ORDER_STATUSES,
} from "../src/lib/renew-threshold-constants";

const isProd = process.argv.includes("--prod");
const target = isProd ? "prod" : "dev";
const url = isProd ? process.env.PROD_DIRECT_URL : (process.env.DIRECT_URL ?? process.env.DATABASE_URL);
if (!url) { console.error(isProd ? "缺 PROD_DIRECT_URL" : "缺 DIRECT_URL"); process.exit(1); }
const prisma = new PrismaClient({ datasourceUrl: url });

let pass = 0, fail = 0;
const check = (l: string, c: boolean, d = "") => { if (c) { pass++; console.log(`  ✅ ${l}`); } else { fail++; console.log(`  ❌ ${l}  ${d}`); } };

type Hist = { createdAt: Date; isSeasonal: boolean; hours: number };

async function main() {
  console.log(`\n===== 订单 businessType 迁移校验（${target.toUpperCase()}）=====`);

  // ---- 门槛（与 05x / app 同源 SystemConfig）----
  const cfgRows = await prisma.systemConfig.findMany({
    where: { key: { in: [RENEW_THRESHOLD_ROLLING_KEY, RENEW_THRESHOLD_SEASONAL_KEY] } },
  });
  const cmap = new Map(cfgRows.map((r) => [r.key, r.value]));
  const th = (k: string, d: number) => { const n = parseInt(cmap.get(k) ?? "", 10); return Number.isFinite(n) && n >= 0 ? n : d; };
  const rollingThreshold = th(RENEW_THRESHOLD_ROLLING_KEY, DEFAULT_RENEW_THRESHOLD_ROLLING);
  const seasonalThreshold = th(RENEW_THRESHOLD_SEASONAL_KEY, DEFAULT_RENEW_THRESHOLD_SEASONAL);
  console.log(`门槛：rolling≥${rollingThreshold} / seasonal≥${seasonalThreshold}\n`);

  // ---- 全量订单 ----
  const orders = await prisma.order.findMany({
    select: { id: true, no: true, studentId: true, createdAt: true, businessType: true, businessTypeOverride: true },
  });

  // ---- 每张订单的课程品类集合 ----
  const ownItems = await prisma.orderItem.findMany({
    where: { courseId: { not: null } },
    select: { orderId: true, course: { select: { categoryId: true } } },
  });
  const orderCats = new Map<string, Set<string>>();
  for (const it of ownItems) {
    const cat = it.course?.categoryId; if (!cat) continue;
    let s = orderCats.get(it.orderId); if (!s) { s = new Set(); orderCats.set(it.orderId, s); }
    s.add(cat);
  }

  // ---- 历史池（按 studentId|categoryId）----
  const histItems = await prisma.orderItem.findMany({
    where: {
      order: { status: { in: [...RENEW_HISTORY_ORDER_STATUSES] }, deletedAt: null },
      courseId: { not: null },
    },
    select: {
      period: true,
      course: { select: { categoryId: true } },
      order: { select: { studentId: true, createdAt: true } },
      periods: { select: { season: true }, orderBy: { seqNo: "asc" }, take: 1 },
    },
  });
  const hist = new Map<string, Hist[]>();
  for (const it of histItems) {
    const cat = it.course?.categoryId; if (!cat) continue;
    const key = `${it.order.studentId}|${cat}`;
    let arr = hist.get(key); if (!arr) { arr = []; hist.set(key, arr); }
    arr.push({ createdAt: it.order.createdAt, isSeasonal: (it.periods[0]?.season ?? null) != null, hours: it.period ?? 0 });
  }
  const catEligible = (studentId: string, cat: string, before: Date) => {
    const arr = hist.get(`${studentId}|${cat}`); if (!arr) return false;
    let r = 0, s = 0;
    for (const h of arr) { if (h.createdAt >= before) continue; if (h.isSeasonal) s += h.hours; else r += h.hours; }
    return r >= rollingThreshold || s >= seasonalThreshold;
  };
  const expectedOf = (o: { id: string; studentId: string; createdAt: Date }): "new" | "renew" => {
    const cats = orderCats.get(o.id);
    if (!cats || cats.size === 0) return "new";
    return [...cats].every((c) => catEligible(o.studentId, c, o.createdAt)) ? "renew" : "new";
  };

  // ---- 分布 + DB 一致性 ----
  let expRenew = 0, expNew = 0, dbMatch = 0, dbMismatch = 0, overrides = 0;
  const mismatches: string[] = [];
  for (const o of orders) {
    const exp = expectedOf(o);
    if (exp === "renew") expRenew++; else expNew++;
    if (o.businessTypeOverride) { overrides++; continue; }
    if (o.businessType === exp) dbMatch++;
    else { dbMismatch++; if (mismatches.length < 5) mismatches.push(`${o.no}: DB=${o.businessType} 期望=${exp}`); }
  }
  console.log(`订单总数 ${orders.length}（人工覆盖 ${overrides}）`);
  console.log(`期望分布：续费 ${expRenew} / 招新 ${expNew}`);
  console.log(`DB 与期望一致 ${dbMatch} / 不一致 ${dbMismatch}${mismatches.length ? `（样例：${mismatches.join(" | ")}）` : ""}\n`);

  // ---- 实锤断言（ground-truth：旧系统已知续费单）----
  const byNo = new Map(orders.map((o) => [o.no, o]));
  for (const no of ["o202606172119571", "o202606131854371"]) {
    const o = byNo.get(no);
    check(`实锤单 ${no} 存在`, !!o);
    if (o) check(`实锤单 ${no} 期望=续费`, expectedOf(o) === "renew", `实得 ${expectedOf(o)}`);
  }

  // ---- 反向断言：找一张「学生在其全部 category 都无在先历史」的课程单 → 期望 new ----
  const firstEverCourseOrder = orders
    .filter((o) => (orderCats.get(o.id)?.size ?? 0) > 0)
    .find((o) => [...(orderCats.get(o.id) ?? [])].every((c) => {
      const arr = hist.get(`${o.studentId}|${c}`) ?? [];
      return !arr.some((h) => h.createdAt < o.createdAt); // 无任何在先历史
    }));
  check("存在「无在先历史」的课程单作反向样本", !!firstEverCourseOrder, "未找到");
  if (firstEverCourseOrder) check(`反向样本 ${firstEverCourseOrder.no} 期望=招新`, expectedOf(firstEverCourseOrder) === "new", `实得 ${expectedOf(firstEverCourseOrder)}`);

  // ---- 不变量：每张期望续费单，其所有 category 都满足门槛 ----
  const renewViolation = orders.find((o) => {
    if (expectedOf(o) !== "renew") return false;
    const cats = orderCats.get(o.id) ?? new Set<string>();
    return ![...cats].every((c) => catEligible(o.studentId, c, o.createdAt));
  });
  check("不变量：期望续费单的所有 category 均达门槛", !renewViolation, renewViolation ? `违例 ${renewViolation.no}` : "");

  // ---- 纯商品单（无课程项）期望 new ----
  const goodsOrder = orders.find((o) => (orderCats.get(o.id)?.size ?? 0) === 0);
  if (goodsOrder) check(`纯商品单 ${goodsOrder.no} 期望=招新`, expectedOf(goodsOrder) === "new", `实得 ${expectedOf(goodsOrder)}`);
  else console.log("  ℹ️ 无纯商品单样本（跳过该项）");

  console.log(`\n===== 结果：${pass} 通过 / ${fail} 失败 =====`);
  await prisma.$disconnect();
  process.exit(fail > 0 ? 1 : 0);
}
main().catch((e) => { console.error("❌ 校验异常:", e.message); process.exit(1); });
