import { getLegacyConn } from "../lib/etl";
(async () => {
  const legacy = await getLegacyConn();
  // 113 自身 legacy 合同：总数 vs 去重 agreement_no
  const [t] = await legacy.query<any[]>(
    `SELECT COUNT(*) total, COUNT(DISTINCT a.agreement_no) distinct_no, SUM(CASE WHEN a.agreement_no IS NULL OR a.agreement_no='' THEN 1 ELSE 0 END) null_no
       FROM trade_order_agreement a JOIN trade_order o ON a.order_id=o.id
      WHERE a.deleted=0 AND a.tenant_id=1 AND o.deleted=0 AND o.tenant_id=1 AND o.dept_id=113`);
  console.log("113 legacy 合同:", JSON.stringify(t[0]));

  // 113 内部重复 agreement_no（同号多行）
  const [dups] = await legacy.query<any[]>(
    `SELECT a.agreement_no, COUNT(*) c FROM trade_order_agreement a JOIN trade_order o ON a.order_id=o.id
      WHERE a.deleted=0 AND a.tenant_id=1 AND o.deleted=0 AND o.tenant_id=1 AND o.dept_id=113
        AND a.agreement_no IS NOT NULL AND a.agreement_no<>''
      GROUP BY a.agreement_no HAVING COUNT(*)>1`);
  const dupRows = dups.reduce((s: number, r: any) => s + (Number(r.c) - 1), 0);
  console.log(`113 内部重复 agreement_no: ${dups.length} 个号，多出 ${dupRows} 行`);

  // 113 的 agreement_no 是否与其他 dept 撞号（跨校区覆盖风险）
  const [cross] = await legacy.query<any[]>(
    `SELECT COUNT(DISTINCT a113.agreement_no) c
       FROM trade_order_agreement a113 JOIN trade_order o113 ON a113.order_id=o113.id
       JOIN trade_order_agreement aox JOIN trade_order oox ON aox.order_id=oox.id
      WHERE a113.deleted=0 AND a113.tenant_id=1 AND o113.dept_id=113 AND o113.deleted=0
        AND aox.deleted=0 AND aox.tenant_id=1 AND oox.dept_id IN (114,122) AND oox.deleted=0
        AND a113.agreement_no=aox.agreement_no AND a113.agreement_no IS NOT NULL AND a113.agreement_no<>''`);
  console.log(`113 与 114/122 撞号(跨校区): ${cross[0].c} 个`);
  await legacy.end();
})().catch((e) => { console.error("ERR", e.message); process.exit(1); });
