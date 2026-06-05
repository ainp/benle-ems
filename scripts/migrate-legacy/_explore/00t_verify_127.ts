/** 只读综合探查东莞星河城 dept=127：system_dept 字段 + 学生/订单量 + 校名是否全噪声（复用 school-noise 单一真相源） */
import { getLegacyConn } from "../lib/etl";
import { findRealSchoolNamesForDept } from "../lib/school-noise";

const DEPT = 127;

async function main() {
  const legacy = await getLegacyConn();

  // 1) system_dept 关键字段
  const [deptRows] = await legacy.query<any[]>(
    `SELECT id, name, franchise, location, address, company_name, status, sort
     FROM system_dept WHERE id=${DEPT} AND deleted=0`
  );
  console.log(`\n=== system_dept 核实（dept=${DEPT}）===`);
  for (const d of deptRows) {
    console.log(`id=${d.id} | name=${d.name} | franchise=${d.franchise} | status=${d.status} | sort=${d.sort}`);
    console.log(`     location=${d.location ?? "(空)"} | company_name=${d.company_name ?? "(空)"} | address=${d.address ?? "(空)"}`);
  }

  // 2) 学生数（口径对齐 03_students：student_info.deleted=0 + dept 关联 deleted=0）
  const sub = `SELECT student_id FROM student_student_dept WHERE dept_id=${DEPT} AND deleted=0`;
  const [stuCnt] = await legacy.query<any[]>(
    `SELECT COUNT(*) c FROM student_info si WHERE si.deleted=0 AND si.id IN (${sub})`
  );
  const [stuDistinct] = await legacy.query<any[]>(
    `SELECT COUNT(DISTINCT si.id) c FROM student_info si WHERE si.deleted=0 AND si.id IN (${sub})`
  );
  console.log(`\n=== 学生量 ===`);
  console.log(`学生数=${stuCnt[0].c} | 去重=${stuDistinct[0].c}`);

  // 3) 订单量（粗探，确认有无真实业务）
  const [ordCnt] = await legacy.query<any[]>(
    `SELECT COUNT(*) c FROM \`order\` WHERE dept_id=${DEPT} AND deleted=0`
  ).catch(() => [[{ c: "N/A(无 order.dept_id)" }]] as any);
  console.log(`订单数(order.dept_id=${DEPT})=${ordCnt[0].c}`);

  // 4) 校名是否全噪声（单一真相源 findRealSchoolNamesForDept，口径与迁移完全一致）
  const real = await findRealSchoolNamesForDept(legacy, DEPT);
  console.log(`\n=== 校名探查（noiseOnly 判定）===`);
  console.log(`真实（非噪声）校名去重数=${real.length}`);
  if (real.length > 0) {
    console.log(`真实校名样例（前 30）：`);
    console.log(real.slice(0, 30).join(" | "));
  } else {
    console.log(`→ 零真实校名 = 全噪声占位校区（候选 noiseOnly=true）`);
  }

  // 5) 全部非空校名分布（含噪声，看占位码构成）
  const cols = ["nursery_school", "primary_school", "middle_school", "high_school"];
  console.log(`\n=== 各学段非空校名 TOP（含噪声）===`);
  for (const col of cols) {
    const [rows] = await legacy.query<any[]>(
      `SELECT TRIM(sd.${col}) nm, COUNT(*) c
       FROM student_info si LEFT JOIN student_detail sd ON sd.student_id=si.id AND sd.deleted=0
       WHERE si.id IN (${sub}) AND si.deleted=0 AND sd.${col} IS NOT NULL AND TRIM(sd.${col})<>''
       GROUP BY TRIM(sd.${col}) ORDER BY c DESC LIMIT 10`
    );
    const summary = rows.map((r) => `${r.nm}(${r.c})`).join(", ");
    console.log(`${col}: ${summary || "(无)"}`);
  }

  await legacy.end();
}
main().catch((e) => { console.error("探查失败:", e.message); process.exit(1); });
