/** 07c_explore_payments - 支付/钱包/定金钱流探查（Phase 5 配套，只读） */
import "dotenv/config"; import { config } from "dotenv"; import mysql from "mysql2/promise";
config({ path: ".env.development.local" });
async function main() {
  const c = await mysql.createConnection({ host: process.env.LEGACY_DB_HOST, port: parseInt(process.env.LEGACY_DB_PORT||"3306"), user: process.env.LEGACY_DB_USER, password: process.env.LEGACY_DB_PASSWORD, database: process.env.LEGACY_DB_NAME, charset:"utf8mb4" });
  const db = process.env.LEGACY_DB_NAME!;

  // 1. pay_wallet 结构
  console.log("===== DESCRIBE pay_wallet =====");
  const [wc] = await c.query<any[]>(`SELECT column_name n, column_type ty, column_comment cc FROM information_schema.columns WHERE table_schema=? AND table_name='pay_wallet' ORDER BY ordinal_position`,[db]);
  for (const x of wc) console.log(`  ${String(x.n).padEnd(22)} ${String(x.ty).padEnd(16)} ${x.cc||""}`);

  // 2. 珠峰 pay_order：经 trade_order(114).pay_order_id 关联
  console.log("\n===== 珠峰(114) pay_order channel/status 分布 =====");
  const [ch] = await c.query<any[]>(`
    SELECT po.channel_code, po.status, COUNT(*) n FROM pay_order po
    WHERE po.id IN (SELECT pay_order_id FROM trade_order WHERE deleted=0 AND tenant_id=1 AND dept_id=114 AND pay_order_id IS NOT NULL)
    GROUP BY po.channel_code, po.status ORDER BY n DESC`);
  for (const r of ch) console.log(`  channel=${String(r.channel_code).padEnd(12)} status=${r.status}  n=${r.n}`);
  const [[pc]] = await c.query<any[]>(`SELECT COUNT(*) n FROM trade_order WHERE deleted=0 AND tenant_id=1 AND dept_id=114 AND pay_order_id IS NOT NULL`);
  console.log(`  珠峰有 pay_order_id 的订单: ${pc.n}`);

  // 3. pay_wallet 珠峰范围（按 user_id 关联到 member？看 wallet 总量 + biz）
  console.log("\n===== pay_wallet 全库概况 =====");
  const [[w]] = await c.query<any[]>(`SELECT COUNT(*) n, SUM(balance) bal, SUM(freeze_price) frz, SUM(balance>0) pos FROM pay_wallet WHERE deleted=0 AND tenant_id=1`);
  console.log(`  钱包数=${w.n}  余额合计=¥${(Number(w.bal)/100).toFixed(2)}  冻结合计=¥${(Number(w.frz)/100).toFixed(2)}  有余额钱包=${w.pos}`);
  const [ws] = await c.query<any[]>(`SELECT * FROM pay_wallet WHERE deleted=0 AND tenant_id=1 AND balance>0 ORDER BY balance DESC LIMIT 2`);
  console.log("  有余额样本:", JSON.stringify(ws,null,1));

  // 4. 定金 spu 订单的钱流：690/693/694/713 这些"定金/补差价"订单怎么支付的
  console.log("\n===== 定金/补差价 spu 订单（珠峰）支付概况 =====");
  const [dep] = await c.query<any[]>(`
    SELECT it.spu_name, COUNT(DISTINCT o.id) orders, SUM(it.pay_price) pay, o.pay_channel_code ch
    FROM trade_order_item it JOIN trade_order o ON it.order_id=o.id
    WHERE it.deleted=0 AND it.tenant_id=1 AND o.dept_id=114 AND o.deleted=0 AND it.spu_id IN (690,693,694,713)
    GROUP BY it.spu_name, o.pay_channel_code ORDER BY orders DESC`);
  for (const r of dep) console.log(`  「${String(r.spu_name).padEnd(16)}」 订单${r.orders} 实付¥${(Number(r.pay)/100).toFixed(2)} 渠道=${r.ch}`);
  await c.end();
}
main().catch(e=>{console.error("❌",e.message);process.exit(1);});
