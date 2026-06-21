/**
 * 01_org_campus - Phase 1c/1d：组织骨架 + 斗门珠峰校区
 *
 * 建 HQ Organization(direct) + 迁旧 system_dept(114 斗门珠峰) → Campus(orgId=HQ)。
 * 写 idmap：org:HQ→orgId、dept:114→campusId（供后续 user/student/order 等引用）。
 *
 *   npx tsx scripts/migrate-legacy/01_org_campus.ts                  # dry-run + dev
 *   npx tsx scripts/migrate-legacy/01_org_campus.ts --apply          # 写 dev
 *   npx tsx scripts/migrate-legacy/01_org_campus.ts --prod --apply   # 写 prod（先开隧道+设 PROD_DIRECT_URL）
 */
import {
  parseEtlOptions, banner, getPrisma, getLegacyConn, IdMapStore,
  ensureProdBackup, runInTx,
} from "./lib/etl";
import { getCampusConfig, isDirect } from "./campus-config";

/** "珠海市斗门区" → { city:"珠海", district:"斗门区" }（对齐 SchoolDict 的 city 不带"市"）*/
function parseLocation(loc: string | null): { city: string; district: string } {
  if (!loc) return { city: "", district: "" };
  const m = loc.match(/^(.+?)市(.+)$/);
  if (m) return { city: m[1], district: m[2] };
  return { city: loc, district: "" };
}

/** yudao status：0=正常 1=停用 → 新系统 1=启用 0=禁用（反转）*/
const mapStatus = (s: number) => (Number(s) === 0 ? 1 : 0);

async function main() {
  const opts = parseEtlOptions("01_org_campus");
  banner(opts);
  ensureProdBackup(opts); // 仅 prod+apply 强制 pg_dump

  const cfg = getCampusConfig(opts.deptId);
  const idmap = new IdMapStore(opts.phase, opts.target, opts.deptId).load();
  const legacy = await getLegacyConn();
  const [rows] = await legacy.query<any[]>(
    `SELECT * FROM system_dept WHERE id=? AND deleted=0`, [opts.deptId]
  );
  await legacy.end();
  if (rows.length === 0) throw new Error(`旧库 system_dept 未找到 id=${opts.deptId}（或已删除）`);
  const d = rows[0];

  // 校验旧库实际 franchise 与 config 一致（防把加盟配成直营或反之）
  if (Number(d.franchise) !== cfg.franchise) {
    throw new Error(`配置不一致：dept ${opts.deptId} 旧库 franchise=${d.franchise} ≠ campus-config ${cfg.franchise}（请核对 campus-config.ts）`);
  }
  console.log(`\n校区类型：${isDirect(cfg) ? "直营（挂总部 HQ）" : `加盟（独立 org=${cfg.orgCode}，多租户隔离）`}`);

  // Campus.city 以 campus-config.city 为权威（已规范化去「市」后缀、对齐 SchoolDict 字典 city）：
  // 旧库 location 可能为空（126 榆林 / 127 东莞星河城 location 全空 → city 落空串）或非标准格式
  // （124/125「陕西省神木市」parseLocation 正则不匹配 → fallback 落整串未去后缀），直接用 location 解析值会致
  // city 空或未规范。故 city 取 cfg.city（恒有值，配置层单一真相源），location 仅用于补 district。
  const { city: locCity, district } = parseLocation(d.location);
  const city = cfg.city || locCity;

  // 字段映射预览
  // Organization 由 campus-config 提供：
  //  - 直营：orgCode=HQ（平台单例锚点，seed-prod.cjs 是权威源，lessons #212）。本脚本让位于 seed：
  //    update 分支留空 {} 绝不覆盖已存在 HQ（保护 seed 的 hq_only/文案/用户改过的字段）；create 值与 seed 一致。
  //  - 加盟：orgCode 独立（如 WHZN）。seed 未建 → create 新建独立租户 org（type=franchisee/dataOwnership=franchisee_only），
  //    触发新系统多租户 RLS 隔离。update:{} 同样保证重跑不覆盖。
  console.log(`\n📋 Organization（${opts.apply ? "upsert" : "将 upsert"} by code=${cfg.orgCode}，已存在则不覆盖）:`);
  const orgData = {
    code: cfg.orgCode,
    name: cfg.orgName,
    shortName: cfg.orgShortName,
    type: cfg.orgType,
    status: 1,
    dataOwnership: cfg.dataOwnership,
  };
  console.log("  " + JSON.stringify(orgData));

  console.log(`\n📋 Campus（旧 dept ${opts.deptId} → ${opts.apply ? "写入" : "将写入"}）:`);
  const campusData = {
    name: d.name as string,
    shortName: null as string | null,
    address: (d.address as string) || null,
    contactMobile: (d.phone as string) || null,
    contactName: null as string | null, // leader_user_id=145，待 Phase 2 用户迁移后再回填
    sort: Number(d.sort) || 0,
    status: mapStatus(d.status),
    priceTier: cfg.priceTier, // 来自 campus-config（114 珠峰=优惠档2）
    city,
    district,
    contractCompanyName: (d.company_name as string) || null,
    contractLegalRep: (d.representative as string) || null,
    contractSealUrl: (d.seal_img as string) || null,
  };
  for (const [k, v] of Object.entries(campusData)) console.log(`  ${k.padEnd(20)} = ${JSON.stringify(v)}`);

  const prisma = getPrisma(opts);
  try {
    await runInTx(prisma, opts, async (tx) => {
      const org = await tx.organization.upsert({
        where: { code: cfg.orgCode },
        update: {}, // 让位于 seed/已存在：一律不动（含 dataOwnership/文案/法人等用户改过的字段）
        create: orgData,
      });
      idmap.set("org", cfg.orgCode, org.id);
      console.log(`\n  → Organization.id = ${org.id}`);

      // 幂等：idmap 优先；idmap 文件若丢失，用 DB 自然键兜底，防止向 prod 重复插入校区。
      // ⚠️ 自然键只用 name + organizationId（与下方 commit 前 dupCheck 同口径）——绝不含 city/district：
      //    city 取 cfg.city 后是「可被修正的值」（如 location 修复把空/「陕西省神木市」改成「东莞」/「神木」），
      //    若把 city/district 纳入自然键，idmap 丢失重跑时新 cfg.city ≠ DB 旧 city → findFirst 查不到 → 误判不存在
      //    → 重复 create 校区（兜底反而失效）。校区在 org 下按 name 唯一，name+org 才是稳定自然键。
      let campusId = idmap.get("dept", opts.deptId);
      // 幽灵防御（2026-06-21 prod 从头重迁踩坑 lessons #321）：db-reset 清空 prod 库后，本地 idmap 里旧
      //   campus newId 仍在，命中后 `tx.campus.update({where:{id}})` → "No record found" 崩（漏跑 runbook
      //   A3.5 清 idmap 时必现）。先验该行是否仍存在；不在则视作未建（清 campusId，回退下方 DB 自然键兜底 /
      //   create 重建）。与 06_products 的 aliveById 同款。正常流程（已清 idmap 或行存在）零行为变化。
      if (campusId) {
        const alive = await tx.campus.findUnique({ where: { id: campusId }, select: { id: true } });
        if (!alive) {
          console.log(`  ⚠ idmap 命中 ${campusId} 但 DB 行已消失（陈旧 idmap，db-reset 残留）→ 回退自然键/create 重建`);
          campusId = undefined;
        }
      }
      if (!campusId) {
        const dup = await tx.campus.findFirst({
          where: {
            name: campusData.name,
            organizationId: org.id,
            deletedAt: null,
          },
        });
        if (dup) {
          campusId = dup.id;
          console.log(`  ⚠ idmap 无记录但 DB 已存在同名校区，复用 ${dup.id}（防重复插入）`);
        }
      }
      let campus;
      if (campusId) {
        campus = await tx.campus.update({
          where: { id: campusId },
          data: { ...campusData, organizationId: org.id },
        });
      } else {
        campus = await tx.campus.create({
          data: { ...campusData, organizationId: org.id },
        });
      }
      idmap.set("dept", opts.deptId, campus.id);
      console.log(`  → Campus.id = ${campus.id}（organizationId=${org.id}）`);

      // 安全门禁：commit 前校验骨架不变量。
      // 注意 organizations/campuses 不受 RLS（租户根/骨架表），故用「唯一性 + 归属」断言而非 RLS 可见性。
      // 任一不满足即 throw → 整个事务回滚（apply 时脏数据当场撤销，绝不落 prod）。
      const dupCheck = await tx.$queryRawUnsafe<{ n: number }[]>(
        `SELECT COUNT(*)::int n FROM campuses WHERE name=$1 AND "organizationId"=$2 AND "deletedAt" IS NULL`,
        campusData.name, org.id
      );
      if (dupCheck[0].n !== 1) {
        throw new Error(`幂等校验失败：运营主体下「${campusData.name}」应恰好 1 条，实际 ${dupCheck[0].n}（重复插入？事务已回滚）`);
      }
      const fresh = await tx.campus.findUniqueOrThrow({
        where: { id: campus.id }, select: { organizationId: true },
      });
      if (fresh.organizationId !== org.id) {
        throw new Error(`归属校验失败：campus.organizationId=${fresh.organizationId} != org ${org.id}（事务已回滚）`);
      }
      console.log(`   ✅ 幂等校验：运营主体下「${campusData.name}」恰好 1 条`);
      console.log(`   ✅ 归属校验：campus.organizationId == org.id`);
    });

    if (opts.apply) {
      idmap.save();
      console.log(`\n✅ 已写入 ${opts.target} 并保存 idmap（${idmap.fileName()}）`);
    } else {
      console.log(`\n🟢 dry-run 完成：以上为将写入内容，已回滚未落库。加 --apply 真正执行。`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error("❌ 迁移失败:", e.message); process.exit(1); });
