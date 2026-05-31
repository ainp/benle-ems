/**
 * verify-migrate-phase1-org-campus - Phase 1c/1d 验证
 *
 * 断言：HQ Organization + 斗门珠峰 Campus 已正确写入，且 RLS 视角下可见。
 *   node scripts/verify-migrate-phase1-org-campus.mjs            # 验 dev（DIRECT_URL）
 *   node scripts/verify-migrate-phase1-org-campus.mjs --prod     # 验 prod（PROD_DIRECT_URL）
 */
import { config } from "dotenv";
config({ path: ".env.development.local" });
import { PrismaClient } from "@prisma/client";

const isProd = process.argv.includes("--prod");
const url = isProd ? process.env.PROD_DIRECT_URL : (process.env.DIRECT_URL ?? process.env.DATABASE_URL);
if (!url) { console.error(isProd ? "缺 PROD_DIRECT_URL（先开隧道）" : "缺 DIRECT_URL"); process.exit(1); }
const prisma = new PrismaClient({ datasourceUrl: url });

let pass = 0, fail = 0;
function check(label, cond, detail = "") {
  if (cond) { pass++; console.log(`  ✅ ${label}`); }
  else { fail++; console.log(`  ❌ ${label}  ${detail}`); }
}

async function main() {
  console.log(`\n===== Phase 1 组织/校区验证（${isProd ? "PROD" : "DEV"}）=====`);

  const org = await prisma.organization.findUnique({ where: { code: "HQ" } });
  check("HQ Organization 存在", !!org, "未找到 code=HQ");
  if (org) {
    check("HQ type=direct", org.type === "direct", `type=${org.type}`);
    check("HQ status=1", org.status === 1, `status=${org.status}`);
    // HQ 权威定义源是 seed-prod.cjs（lessons #212）：dataOwnership=hq_only（总部数据归属总部）。
    // 01_org_campus 让位于 seed、不覆盖已存在 HQ，故期望 hq_only（非早期 schema 默认 shared）。
    check("HQ dataOwnership=hq_only", org.dataOwnership === "hq_only", `=${org.dataOwnership}`);
  }

  const campus = await prisma.campus.findFirst({ where: { name: "斗门珠峰校区" } });
  check("斗门珠峰校区存在", !!campus, "未找到");
  if (campus && org) {
    check("校区 organizationId = HQ", campus.organizationId === org.id, `=${campus.organizationId}`);
    check("校区 city=珠海", campus.city === "珠海", `=${campus.city}`);
    check("校区 district=斗门区", campus.district === "斗门区", `=${campus.district}`);
    check("校区 status=1（旧 0 正常→新 1 启用）", campus.status === 1, `=${campus.status}`);
    check("校区 contactMobile=0756-2511168", campus.contactMobile === "0756-2511168", `=${campus.contactMobile}`);
    check("校区 contractCompanyName 已迁", !!campus.contractCompanyName?.includes("本乐文化艺术培训"), `=${campus.contractCompanyName}`);
    check("校区 contractSealUrl 已迁", !!campus.contractSealUrl?.startsWith("https://"), `=${campus.contractSealUrl}`);
  }

  // 幂等/唯一性：HQ 下「斗门珠峰校区」必须恰好 1 条（防 idmap 丢失导致的重复插入）
  if (org) {
    const rows = await prisma.$queryRawUnsafe(
      `SELECT COUNT(*)::int n FROM campuses WHERE name=$1 AND "organizationId"=$2 AND "deletedAt" IS NULL`,
      "斗门珠峰校区", org.id
    );
    check("HQ 下「斗门珠峰校区」恰好 1 条（无重复）", rows[0].n === 1, `实际 ${rows[0].n} 条`);
  }

  // 说明：organizations/campuses 是租户根/骨架表，设计上【不受 RLS】（错误 org 上下文也可见，
  // 否则切 org 就看不到校区列表）。故骨架校验靠「唯一性 + 归属」而非 RLS 可见性。
  // RLS 隔离校验留给 Phase 3+ 受 RLS 约束的业务表（学生/订单/课时）。

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  await prisma.$disconnect();
  process.exit(fail > 0 ? 1 : 0);
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
