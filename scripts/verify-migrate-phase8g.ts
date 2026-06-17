/**
 * verify-migrate-phase8g — 欠费在读学员退课（08g）验证
 *
 *   dev:  npx tsx scripts/verify-migrate-phase8g.ts --dept=114
 *   prod: ssh -f -N -L 15432:127.0.0.1:21432 deploy@ems.ben-le.cn
 *         npx tsx scripts/verify-migrate-phase8g.ts --dept=114 --prod
 *
 * 不变量（08g 收尾后必须成立）：
 *   本校区【未结课】班级(status≠3, deduct>0) 的【在读】成员(status=1)，
 *   其【全部】关联 active 期(classId=本班/未退/订单已支付[5,10,20]) 的 MAX(periodHours-consumedHours) ≥ deduct。
 *   口径与 08f 回填 / 08g 一致（含已对账 20），否则 status=20 漏判 = 假绿。
 *   ⟺ 不存在「在读但所有在班期剩余 < 扣课时（不够下次点名）」的成员 = 违规数 0。
 *
 * 信息性（不断言，范围外）：已结课班级(status=3) 的同类成员保留不退（课时正常耗尽属历史）。
 */
import { config } from "dotenv";
import { PrismaClient } from "@prisma/client";
import { getCampusConfig, isDirect } from "./migrate-legacy/campus-config";

const argv = process.argv.slice(2);
const isProd = argv.includes("--prod");
const dept = parseInt(argv.find((a) => a.startsWith("--dept="))?.split("=")[1] ?? "", 10);
if (Number.isNaN(dept)) {
  console.error("❌ --dept=<旧库 dept_id> 必填（如 --dept=114）");
  process.exit(1);
}
const cfg = getCampusConfig(dept);

config({ path: ".env.development.local" });

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log(`  ✅ ${m}`); } else { fail++; console.log(`  ❌ ${m}`); } };

type Row = { activeViol: bigint; endedViol: bigint };

(async () => {
  let url: string;
  if (isProd) {
    config({ path: ".env.production.local", override: true });
    url = `postgresql://${process.env.POSTGRES_USER}:${process.env.POSTGRES_PASSWORD}@127.0.0.1:15432/${process.env.POSTGRES_DB}?schema=public`;
  } else {
    url = process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? "";
  }
  const prisma = new PrismaClient({ datasourceUrl: url });

  try {
    const campus = await prisma.campus.findFirst({
      where: { name: `${cfg.campusName}校区`, organization: { is: { code: cfg.orgCode } } },
      include: { organization: { select: { code: true } } },
    });
    if (!campus) {
      console.error(`❌ 未找到校区「${cfg.campusName}」（dept=${dept}），基础层是否已迁？`);
      process.exit(1);
    }
    const cId = campus.id;
    console.log(`${isProd ? "PROD" : "DEV"} 校区: ${campus.name}  org=${campus.organization?.code}（${isDirect(cfg) ? "直营·HQ" : "加盟·RLS"}）\n`);

    // 一把 SQL 同时算「未结课违规」（须为 0）与「已结课违规」（信息性，范围外保留）。
    const rows = await prisma.$queryRawUnsafe<Row[]>(
      `WITH active_periods AS (
         SELECT oip."classId" AS class_id, o."studentId" AS student_id,
                MAX(oip."periodHours" - oip."consumedHours") AS max_remain
         FROM order_item_periods oip
         JOIN order_items oi ON oi.id = oip."orderItemId"
         JOIN orders o       ON o.id  = oi."orderId"
         WHERE oip."refundedAt" IS NULL AND o."deletedAt" IS NULL AND o.status IN (5,10,20)
         GROUP BY oip."classId", o."studentId"
       )
       SELECT
         COUNT(*) FILTER (WHERE c.status <> 3) AS "activeViol",
         COUNT(*) FILTER (WHERE c.status = 3)  AS "endedViol"
       FROM class_students cs
       JOIN classes c         ON c.id = cs."classId"
       JOIN active_periods ap ON ap.class_id = cs."classId" AND ap.student_id = cs."studentId"
       WHERE cs.status = 1
         AND c."campusId" = $1
         AND c."deletedAt" IS NULL
         AND c.deduct > 0
         AND ap.max_remain < c.deduct`,
      cId,
    );
    const activeViol = Number(rows[0].activeViol);
    const endedViol = Number(rows[0].endedViol);

    console.log("== 不变量：未结课班级零欠费在读成员 ==");
    ok(activeViol === 0, `未结课班(status≠3)「在读且所有在班期剩余<扣课时」成员 = ${activeViol}（期望 0）`);

    console.log("\n== 信息性（范围外，不断言）==");
    console.log(`  ℹ️ 已结课班(status=3) 同类成员保留 = ${endedViol}（课时正常耗尽属历史，按用户决策不退）`);

    // 反向证据：抽一个未结课班的在读成员，确认其确有 active 期且剩余≥扣课时（取数链通 + 不变量正向成立）。
    const sample = await prisma.classStudent.findFirst({
      where: { status: 1, class: { campusId: cId, deletedAt: null, status: { in: [0, 1, 2] }, deduct: { gt: 0 } } },
      include: { class: { select: { name: true, deduct: true } } },
    });
    if (sample) {
      const aps = await prisma.orderItemPeriod.findMany({
        where: {
          classId: sample.classId, refundedAt: null,
          orderItem: { order: { studentId: sample.studentId, deletedAt: null, status: { in: [5, 10, 20] } } },
        },
        select: { periodHours: true, consumedHours: true },
      });
      if (aps.length > 0) {
        const maxRemain = Math.max(...aps.map((p) => p.periodHours - p.consumedHours));
        ok(maxRemain >= sample.class.deduct,
          `样本未结课在读成员 [${sample.class.name?.slice(0, 20)}] 最高在班期剩余 ${maxRemain} ≥ 扣课时 ${sample.class.deduct}`);
      } else {
        console.log(`  ℹ️ 样本在读成员无关联期（占位/未匹配，规则不适用，跳过正向断言）`);
      }
    } else {
      console.log(`  ℹ️ 本校区无「未结课+在读+有扣课时」样本班（小校区全已结课），跳过正向断言`);
    }

    console.log(`\n${fail === 0 ? "✅" : "❌"} 验证结果：${pass} 通过 / ${fail} 失败`);
    process.exit(fail === 0 ? 0 : 1);
  } finally {
    await prisma.$disconnect();
  }
})();
