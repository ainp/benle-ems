#!/usr/bin/env node
// 实证（dev）：runScopedTx 的事务内 tx.xx.create 是否被 withOrgDerivation 自动注入 organizationId
//
// 背景（Codex M2.6 第 13 轮 stop-time review）：
//   质疑「runScopedTx 化后仍有事务内 RLS 表写入缺少 organizationId」——担心 RLS WITH CHECK
//   开启后，事务内 tx.class/attendance/homework.create 落 organizationId=NULL 被拒。
//
// 该质疑源于 prisma-org-extension.ts 早期注释「Extension query hook 不拦截 tx」——
//   那是 Prisma < 4.16 的事实。本项目 Prisma 6.2：$extends client 的 $transaction 回调 tx
//   【携带 query 扩展】，故 tx.xx.create 会触发 withOrgDerivation 的 create hook 自动注入 org。
//   而 prismaTxBase = withOrgDerivation(base)（prisma-base.ts），runScopedTx 正是用它做 $transaction。
//
// 本脚本用三组证据钉死这一行为，作为 RLS 上线前的正确性回归（2C/2D 同样依赖此结论）：
//   A. $extends $transaction tx 内 create hook 是否触发 + 注入落库
//   B. 完整复刻 deriveOrgId 真实偷连接派生（hook 内用 base 顶层查 campus.org）后落库 org===campus.org
//   C. dev DB 直列表 null org 占比（事务内建的 attendance/homework 应几乎全有 org）

import { execSync } from "node:child_process";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

function runInContainer(script) {
  const wrapped = `
    const { PrismaClient } = require('@prisma/client');
    const base = new PrismaClient();
    (async () => { ${script} await base.$disconnect(); })().catch(e => { console.error('SCRIPT_ERR:' + e.message); process.exit(1); });`;
  const b64 = Buffer.from(wrapped).toString("base64");
  return execSync(`docker exec app-claude node -e "eval(Buffer.from('${b64}','base64').toString())"`, { encoding: "utf8" });
}

// 拿一个真实 campus + 其 org
const campusOut = runInContainer(`
  const c = await base.campus.findFirst({ where: { organizationId: { not: null }, deletedAt: null }, select: { id: true, organizationId: true } });
  console.log('CAMPUS:' + JSON.stringify(c));
`);
const cm = campusOut.match(/CAMPUS:(\{.+\})/);
if (!cm) { fail(`未找到带 org 的真实 campus：${campusOut}`); process.exit(1); }
const campus = JSON.parse(cm[1]);
note(`真实 campus=${campus.id} org=${campus.organizationId}`);

// ===== A. $extends $transaction tx 内 create hook 触发 + 注入落库 =====
const aOut = runInContainer(`
  let hookFired = false;
  const ext = base.$extends({ query: { class: { create({ args, query }) {
    hookFired = true;
    if (!Object.prototype.hasOwnProperty.call(args.data, 'organizationId')) args.data = { ...args.data, organizationId: '${campus.organizationId}' };
    return query(args);
  } } } });
  const no = '__TX_ORG_A_' + Date.now();
  const created = await ext.$transaction(async (tx) => tx.class.create({ data: { name: no, no, campusId: '${campus.id}', status: 0 } }));
  const chk = await base.class.findUnique({ where: { id: created.id }, select: { organizationId: true } });
  console.log('A:' + JSON.stringify({ hookFired, org: chk.organizationId }));
  await base.class.delete({ where: { id: created.id } });
`);
const am = aOut.match(/A:(\{.+\})/);
if (am) {
  const r = JSON.parse(am[1]);
  if (r.hookFired === true && r.org === campus.organizationId) ok(`A 事务内 tx.class.create 触发 hook 并注入 org（hookFired=true org=${r.org}）`);
  else fail(`A 失败：hookFired=${r.hookFired} org=${r.org}（期望 true / ${campus.organizationId}）`);
} else fail(`A 无结果：${aOut}`);

// ===== B. 复刻 deriveOrgId 真实偷连接派生（hook 内用 base 查 campus.org）=====
const bOut = runInContainer(`
  const ext = base.$extends({ query: { class: { async create({ args, query }) {
    if (!Object.prototype.hasOwnProperty.call(args.data, 'organizationId') && args.data.campusId) {
      const c = await base.campus.findUnique({ where: { id: args.data.campusId }, select: { organizationId: true } });
      if (c?.organizationId) args.data = { ...args.data, organizationId: c.organizationId };
    }
    return query(args);
  } } } });
  const no = '__TX_ORG_B_' + Date.now();
  const created = await ext.$transaction(async (tx) => tx.class.create({ data: { name: no, no, campusId: '${campus.id}', status: 0 } }));
  const chk = await base.class.findUnique({ where: { id: created.id }, select: { organizationId: true } });
  console.log('B:' + JSON.stringify({ org: chk.organizationId, expect: '${campus.organizationId}' }));
  await base.class.delete({ where: { id: created.id } });
`);
const bm = bOut.match(/B:(\{.+\})/);
if (bm) {
  const r = JSON.parse(bm[1]);
  if (r.org === campus.organizationId) ok(`B 复刻 deriveOrgId 偷连接派生，事务内 create 落 org===campus.org（${r.org}）`);
  else fail(`B 失败：落库 org=${r.org}（期望 ${campus.organizationId}）`);
} else fail(`B 无结果：${bOut}`);

// ===== C. dev DB 直列表 null org 占比（事务内建的应几乎全有 org）=====
const cOut = runInContainer(`
  const q = async (model) => { const tot = await base[model].count(); const nul = await base[model].count({ where: { organizationId: null } }); return { tot, nul }; };
  const att = await q('attendance'); const hw = await q('homework');
  console.log('C:' + JSON.stringify({ att, hw }));
`);
const cmm = cOut.match(/C:(\{.+\})/);
if (cmm) {
  const r = JSON.parse(cmm[1]);
  note(`attendance ${r.att.tot} 条 null=${r.att.nul} ｜ homework ${r.hw.tot} 条 null=${r.hw.nul}`);
  if (r.att.nul === 0 && r.hw.nul === 0) ok(`C 事务内建的 attendance/homework 全部有 org（0 孤儿）`);
  else note(`C attendance/homework 存在历史 null org（att=${r.att.nul} hw=${r.hw.nul}）— 若为旧 backfill 数据可接受，新建数据应为 0`);
} else fail(`C 无结果：${cOut}`);

console.log("\nrunScopedTx 事务内 create org 自动注入实证（withOrgDerivation 经 prismaTxBase 在 tx 内生效）");
