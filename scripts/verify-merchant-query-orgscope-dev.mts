/**
 * dev 验证：queryMerchantAccounts 跨组织读取防护（Codex 一并修）
 * 全局 prisma bypass RLS → 显式 orgScope 过滤：super_admin 看全部，加盟商只看本 org，跨 org campusId 被挡。
 * 跑法：node_modules/.bin/tsx scripts/verify-merchant-query-orgscope-dev.mts
 */
import { readFileSync } from "node:fs";
for (const line of readFileSync(".env.development.local", "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
process.env.CHROMIUM_TOKEN ||= "verify-dummy-token-0123456789";

const fails: string[] = [];
const ok = (m: string) => console.log(`  ✅ ${m}`);
const bad = (m: string) => { console.log(`  ❌ ${m}`); fails.push(m); };
const assert = (c: boolean, m: string) => (c ? ok(m) : bad(m));

async function main() {
  const { queryMerchantAccounts } = await import("@/services/merchant-account.service");
  const { prisma } = await import("@/lib/prisma");
  const { runWithRlsBypass } = await import("@/lib/prisma-rls-context");
  // merchant_accounts 受 deny-by-default RLS；剥离 RLS 层（bypass）纯测应用层 orgScope 过滤逻辑。
  // 生产 GET 经 withAuth ALS 上下文 RLS 隔离 + 本应用层 orgScope 兜底 = 双层防御。
  type Scope = { orgIds: string[]; orgScopeAll: boolean };
  const q = (scope: Scope, campusId?: string) => runWithRlsBypass(() => queryMerchantAccounts(scope, campusId));

  const yin = await prisma.campus.findFirst({ where: { name: "印象城旗舰校区" }, select: { organizationId: true } });
  const dg = await prisma.campus.findFirst({ where: { name: "东莞星河城校区" }, select: { id: true, organizationId: true } });
  if (!yin?.organizationId || !dg?.organizationId) { bad("找不到印象城/东莞星河城校区 fixture"); process.exit(1); }
  const hqOrg = yin.organizationId, fOrg = dg.organizationId, fCampus = dg.id;
  const hqCampusCount = await prisma.campus.count({ where: { organizationId: hqOrg } });

  console.log("\n=== queryMerchantAccounts orgScope 过滤 ===");
  const all = await q({ orgIds: [], orgScopeAll: true });
  assert(all.length === 30, `① super_admin(orgScopeAll) 看全部 30 行（实得 ${all.length}）`);

  const hq = await q({ orgIds: [hqOrg], orgScopeAll: false });
  assert(hq.length === hqCampusCount * 2 && hq.every((a) => a.organizationId === hqOrg),
    `② HQ scope 只见本 org ${hqCampusCount * 2} 行（实得 ${hq.length}）`);

  const f = await q({ orgIds: [fOrg], orgScopeAll: false });
  assert(f.length === 2 && f.every((a) => a.organizationId === fOrg), `③ 加盟商 scope 只见本 org 2 行（实得 ${f.length}）`);

  const empty = await q({ orgIds: [], orgScopeAll: false });
  assert(empty.length === 0, `④ 空 orgScope → 0 行（实得 ${empty.length}）`);

  const cross = await q({ orgIds: [hqOrg], orgScopeAll: false }, fCampus);
  assert(cross.length === 0, `⑤ 跨 org campusId（HQ scope 查加盟商校区）被挡 → 0 行（实得 ${cross.length}）`);

  const own = await q({ orgIds: [fOrg], orgScopeAll: false }, fCampus);
  assert(own.length === 2, `⑥ 同 org campusId（加盟商查自己校区）→ 2 行（实得 ${own.length}）`);

  console.log(fails.length ? `\n❌ ${fails.length} 项失败` : `\n✅ 全部通过`);
  process.exit(fails.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
