/**
 * 07_explore_orders - 旧交易体系探查（Phase 5，只读）
 *
 * 目标：搞清旧库 trade_order / trade_order_item / pay_order / pay_refund 如何表达
 *   新系统已演化出的：订单状态机(0/5/10/20/30/40)、拆期(OrderItemPeriod)、
 *   三路支付(offline/wechat/alipay)、退费(refundType 1-6)、转期(PeriodTransfer)。
 *
 * ⚠️ 旧库只读账号，本脚本仅 SELECT / SHOW / information_schema，绝不写。
 */
import "dotenv/config";
import { config } from "dotenv";
import mysql from "mysql2/promise";
config({ path: ".env.development.local" });

async function desc(c: mysql.Connection, db: string, t: string) {
  const [exist] = await c.query<any[]>(
    `SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=? AND table_name=?`,
    [db, t],
  );
  if (!exist[0]?.n) {
    console.log(`\n===== ${t} —— ⚠️ 表不存在 =====`);
    return false;
  }
  console.log(`\n===== DESCRIBE ${t} =====`);
  const [cols] = await c.query<any[]>(
    `SELECT column_name n, column_type ty, column_comment cc FROM information_schema.columns
     WHERE table_schema=? AND table_name=? ORDER BY ordinal_position`,
    [db, t],
  );
  for (const x of cols) {
    console.log(`  ${String(x.n).padEnd(24)} ${String(x.ty).padEnd(20)} ${x.cc || ""}`);
  }
  return true;
}

/** 分组计数（看枚举分布） */
async function dist(c: mysql.Connection, t: string, col: string, where = "deleted=0 AND tenant_id=1") {
  try {
    const [rows] = await c.query<any[]>(
      `SELECT ${col} k, COUNT(*) n FROM ${t} WHERE ${where} GROUP BY ${col} ORDER BY ${col}`,
    );
    const parts = rows.map((r) => `${r.k}=${r.n}`).join("  ");
    console.log(`  [${t}.${col}] ${parts || "(空)"}`);
  } catch (e: any) {
    console.log(`  [${t}.${col}] ⚠️ ${e.message}`);
  }
}

async function main() {
  const c = await mysql.createConnection({
    host: process.env.LEGACY_DB_HOST,
    port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
    user: process.env.LEGACY_DB_USER,
    password: process.env.LEGACY_DB_PASSWORD,
    database: process.env.LEGACY_DB_NAME,
    charset: "utf8mb4",
    connectTimeout: 15000,
  });
  const db = process.env.LEGACY_DB_NAME!;
  console.log("✅ 已连接旧库（只读）:", db);

  // ---- 1. 表结构 ----
  const tables = [
    "trade_order",
    "trade_order_item",
    "trade_order_agreement",
    "pay_order",
    "pay_order_extension",
    "pay_refund",
    "pay_wallet",
    "pay_wallet_transaction",
    "pay_app",
  ];
  const present: Record<string, boolean> = {};
  for (const t of tables) present[t] = await desc(c, db, t);

  // ---- 2. 计数 ----
  console.log(`\n===== 计数（deleted=0 AND tenant_id=1）=====`);
  for (const t of tables) {
    if (!present[t]) continue;
    try {
      const [[r]] = await c.query<any[]>(`SELECT COUNT(*) n FROM ${t} WHERE deleted=0 AND tenant_id=1`);
      console.log(`  ${t.padEnd(26)} ${r.n}`);
    } catch (e: any) {
      // 有些表可能没有 tenant_id 列
      try {
        const [[r]] = await c.query<any[]>(`SELECT COUNT(*) n FROM ${t} WHERE deleted=0`);
        console.log(`  ${t.padEnd(26)} ${r.n}  (无 tenant_id 列)`);
      } catch (e2: any) {
        console.log(`  ${t.padEnd(26)} ⚠️ ${e2.message}`);
      }
    }
  }

  // ---- 3. 枚举分布（状态机线索）----
  console.log(`\n===== 枚举分布 =====`);
  if (present["trade_order"]) {
    await dist(c, "trade_order", "status");
    await dist(c, "trade_order", "type");
    await dist(c, "trade_order", "pay_status");
    await dist(c, "trade_order", "pay_channel_code");
    await dist(c, "trade_order", "refund_status");
    await dist(c, "trade_order", "comment_status");
  }
  if (present["pay_order"]) {
    await dist(c, "pay_order", "status");
    await dist(c, "pay_order", "channel_code");
  }
  if (present["pay_refund"]) {
    await dist(c, "pay_refund", "status");
    await dist(c, "pay_refund", "type");
    await dist(c, "pay_refund", "channel_code");
  }
  if (present["trade_order_item"]) {
    await dist(c, "trade_order_item", "status");
  }

  // ---- 4. 样本（关注定制列：period / season_tag / 课程关联）----
  if (present["trade_order"]) {
    console.log(`\n===== trade_order 样本（前2，全字段）=====`);
    const [o] = await c.query<any[]>(`SELECT * FROM trade_order WHERE deleted=0 AND tenant_id=1 ORDER BY id DESC LIMIT 2`);
    console.log(JSON.stringify(o, null, 1));
  }
  if (present["trade_order_item"]) {
    console.log(`\n===== trade_order_item 样本（前3，全字段；关注 spu_id/sku_id/period/season_tag）=====`);
    const [i] = await c.query<any[]>(`SELECT * FROM trade_order_item WHERE deleted=0 AND tenant_id=1 ORDER BY id DESC LIMIT 3`);
    console.log(JSON.stringify(i, null, 1));
  }
  if (present["pay_order"]) {
    console.log(`\n===== pay_order 样本（前2）=====`);
    const [p] = await c.query<any[]>(`SELECT * FROM pay_order WHERE deleted=0 AND tenant_id=1 ORDER BY id DESC LIMIT 2`);
    console.log(JSON.stringify(p, null, 1));
  }
  if (present["pay_refund"]) {
    console.log(`\n===== pay_refund 样本（前2）=====`);
    const [r] = await c.query<any[]>(`SELECT * FROM pay_refund WHERE deleted=0 AND tenant_id=1 ORDER BY id DESC LIMIT 2`);
    console.log(JSON.stringify(r, null, 1));
  }

  // ---- 5. 关联完整性：order ↔ item ↔ pay ----
  console.log(`\n===== 关联完整性 =====`);
  if (present["trade_order"] && present["trade_order_item"]) {
    const [[r]] = await c.query<any[]>(
      `SELECT COUNT(DISTINCT oi.order_id) n FROM trade_order_item oi
       WHERE oi.deleted=0 AND oi.tenant_id=1`,
    );
    console.log(`  有订单项的订单数: ${r.n}`);
    const [[avg]] = await c.query<any[]>(
      `SELECT ROUND(AVG(cnt),2) a, MAX(cnt) m FROM (
         SELECT order_id, COUNT(*) cnt FROM trade_order_item WHERE deleted=0 AND tenant_id=1 GROUP BY order_id
       ) t`,
    );
    console.log(`  每单平均项数: ${avg.a}  最多: ${avg.m}`);
  }
  if (present["trade_order"] && present["pay_order"]) {
    // pay_order 如何关联回 trade_order？看 merchant_order_id
    const [cols] = await c.query<any[]>(
      `SELECT column_name n FROM information_schema.columns
       WHERE table_schema=? AND table_name='pay_order' AND column_name LIKE '%order%'`, [db],
    );
    console.log(`  pay_order 关联列: ${cols.map((x) => x.n).join(", ")}`);
  }

  await c.end();
  console.log("\n✅ 07_explore_orders 完成（只读）");
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
