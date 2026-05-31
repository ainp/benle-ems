/** 00e - 探查旧库所有校区(system_dept) + 各校区数据规模（只读，为第二校区验证选型） */
import { getLegacyConn } from "../lib/etl";

async function main() {
  const c = await getLegacyConn();
  console.log("✅ 已连接旧库（只读）\n");

  const [depts] = await c.query<any[]>(`
    SELECT d.id, d.name, d.franchise, d.status,
      (SELECT COUNT(*) FROM trade_order o WHERE o.dept_id=d.id AND o.deleted=0 AND o.tenant_id=1) orders,
      (SELECT COUNT(DISTINCT o.student_id) FROM trade_order o WHERE o.dept_id=d.id AND o.deleted=0 AND o.tenant_id=1) students,
      (SELECT COUNT(*) FROM student_class_hour h WHERE h.dept_id=d.id AND h.deleted=0 AND h.tenant_id=1) class_hours,
      (SELECT COUNT(*) FROM classes_info ci WHERE ci.dept_id=d.id AND ci.deleted=0) classes
    FROM system_dept d WHERE d.deleted=0
    ORDER BY orders DESC`);
  console.log("=== 旧库各校区数据规模（按订单数降序）===");
  console.log("  dept_id  franchise  orders  students  classHrs  classes  名称");
  for (const d of depts) {
    const fr = Number(d.franchise) === 0 ? "直营" : `加盟${d.franchise}`;
    console.log(`  ${String(d.id).padEnd(7)} ${fr.padEnd(8)} ${String(d.orders).padStart(6)} ${String(d.students).padStart(8)} ${String(d.class_hours).padStart(8)} ${String(d.classes).padStart(7)}  ${d.name}`);
  }
  const [tot] = await c.query<any[]>(`SELECT COUNT(*) n FROM system_dept WHERE deleted=0`);
  console.log(`\n校区总数: ${tot[0].n}`);
  await c.end();
  console.log("✅ 完成（只读）");
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
