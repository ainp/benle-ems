#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M3-A 第五批 dev 验证：加盟商运营看板（HQ 视角）
//
// 覆盖：
//   Case0 注入 1 加盟商 + agreement + 3 settlement(status=1/2/3) + 1 anomaly notification + HQ/加盟商账号
//   Case1 HQ 视角 GET /api/admin/franchise/dashboard 200 + 字段契约（kpis≥5、revenueTrend≥1、royaltyBreakdown≥3、anomalyTimeline≥1）
//   Case2 status=1 不入趋势图（趋势金额仅含 status≥2 的 settlement）
//   Case3 status≥2 入图（趋势金额含 status=2 + status=3）
//   Case4 加盟商账号 → 403
//   Case5 from/to 远期窗口 → 空数据安全（kpis 仍渲染、revenueTrend 长度=窗口月数、其它为空）
//   Case6 Top10 排序按 totalPayableCents desc
//   Case7/8 非法 payload 拒绝（YYYY-MM 格式 / from>to）
//
// 跑法：node scripts/verify-franchise-dashboard-dev.mjs

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";
const HQ_ORG_ID = process.env.HQ_ORG_ID ?? "cmpdxdogw0000o8010jpeezqa";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

function psql(sql) {
  return execSync(
    `docker exec postgres-claude psql -U ems -d ems -t -A -c ${JSON.stringify(sql)}`,
    { encoding: "utf8" }
  ).trim();
}

function prismaExec(script) {
  const wrapped = `const { PrismaClient } = require('@prisma/client');
  const { hash } = require('bcryptjs');
  const p = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
  (async () => { ${script} await p.$disconnect(); })().catch(e => { console.error(e); process.exit(1); });`;
  const b64 = Buffer.from(wrapped).toString("base64");
  return execSync(
    `docker exec app-claude node -e "eval(Buffer.from('${b64}','base64').toString())"`,
    { encoding: "utf8" }
  );
}

const STAMP = Date.now();
const PASS = adminPass();

function offsetMonth(n) {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() - n);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
const M1 = offsetMonth(1); // 上月：A status=2, B status=2
const M2 = offsetMonth(2); // 上上月：A status=3
const M3 = offsetMonth(3); // 上上上月：A status=1（不入图）

const ORG_CODE_A = `T_FD_A_${STAMP}`;
const ORG_CODE_B = `T_FD_B_${STAMP}`;
const HQ_USER = `__e2e_fd_hq_${STAMP}`;
const FR_USER = `__e2e_fd_fr_${STAMP}`;

const cleanup = {
  orgIdA: null, orgIdB: null, agIdA: null, agIdB: null,
  settlementIds: [], notificationIds: [], userIds: [],
};

async function doCleanup() {
  try {
    // 删全部同 relatedId 的告警（含 createMany 的 3 行）
    for (const id of cleanup.settlementIds) {
      psql(`DELETE FROM notifications WHERE type = 'franchise_revenue_anomaly' AND "relatedId" = 'anomaly:${id}'`);
    }
    // 清 Case11 bulk 35 条 anomaly（按 STAMP 前缀）
    psql(`DELETE FROM notifications WHERE type = 'franchise_revenue_anomaly' AND "relatedId" LIKE 'anomaly:zzzz-bulk-${STAMP}-%'`);
    // 清 Case13 freshest anomaly
    psql(`DELETE FROM notifications WHERE type = 'franchise_revenue_anomaly' AND "relatedId" = 'anomaly:aaaa-freshest-${STAMP}'`);
    for (const id of cleanup.notificationIds) psql(`DELETE FROM notifications WHERE id = '${id}'`);
    for (const id of cleanup.settlementIds) psql(`DELETE FROM franchise_settlements WHERE id = '${id}'`);
    if (cleanup.agIdA) psql(`DELETE FROM franchise_agreements WHERE id = '${cleanup.agIdA}'`);
    if (cleanup.agIdB) psql(`DELETE FROM franchise_agreements WHERE id = '${cleanup.agIdB}'`);
    for (const uid of cleanup.userIds) {
      psql(`DELETE FROM user_organizations WHERE "userId" = '${uid}'`);
      psql(`DELETE FROM user_roles WHERE "userId" = '${uid}'`);
      psql(`DELETE FROM users WHERE id = '${uid}'`);
    }
    if (cleanup.orgIdA) psql(`DELETE FROM organizations WHERE id = '${cleanup.orgIdA}'`);
    if (cleanup.orgIdB) psql(`DELETE FROM organizations WHERE id = '${cleanup.orgIdB}'`);
    note("cleanup 完成");
  } catch (e) { console.error("[cleanup]", e.message); }
}

function seedFixture() {
  const script = `
    const stamp = ${STAMP};
    const pwHash = await hash('${PASS}', 12);

    const orgA = await p.organization.create({ data: {
      code: '${ORG_CODE_A}', name: 'M3-A 看板-A-' + stamp, shortName: 'KB-A', type: 'franchisee', status: 1,
    }});
    const orgB = await p.organization.create({ data: {
      code: '${ORG_CODE_B}', name: 'M3-A 看板-B-' + stamp, shortName: 'KB-B', type: 'franchisee', status: 1,
    }});

    const agA = await p.franchiseAgreement.create({ data: {
      organizationId: orgA.id, contractNo: 'FD-A-' + stamp,
      effectiveFrom: new Date('2020-01-01T00:00:00.000Z'),
      effectiveTo: new Date('2099-12-31T00:00:00.000Z'),
      status: 1, royaltyRate: 0.15, royaltyBase: 'gross_revenue',
      monthlyManagementFee: 1000, settlementDay: 10,
    }});
    const agB = await p.franchiseAgreement.create({ data: {
      organizationId: orgB.id, contractNo: 'FD-B-' + stamp,
      effectiveFrom: new Date('2020-01-01T00:00:00.000Z'),
      effectiveTo: new Date('2099-12-31T00:00:00.000Z'),
      status: 1, royaltyRate: 0.10, royaltyBase: 'gross_revenue',
      monthlyManagementFee: 500, settlementDay: 10,
    }});

    // 4 份 settlement
    //   A@M1: status=2  gross=100000  totalPayable=115000
    //   A@M2: status=3  gross=200000  totalPayable=130000
    //   A@M3: status=1  gross=999999  totalPayable=99999   (不入图)
    //   B@M1: status=2  gross=50000   totalPayable=55000
    //   预期 Top10：A 245000 > B 55000
    const s1 = await p.franchiseSettlement.create({ data: {
      organizationId: orgA.id, agreementId: agA.id, periodMonth: '${M1}',
      grossRevenueCents: 100000, netRevenueCents: 95000, tuitionRevenueCents: 80000, textbookRevenueCents: 20000,
      royaltyAmountCents: 15000, managementFeeCents: 100000, totalPayableCents: 115000,
      status: 2, generatedAt: new Date(), confirmedAt: new Date(),
    }});
    const s2 = await p.franchiseSettlement.create({ data: {
      organizationId: orgA.id, agreementId: agA.id, periodMonth: '${M2}',
      grossRevenueCents: 200000, netRevenueCents: 190000, tuitionRevenueCents: 160000, textbookRevenueCents: 40000,
      royaltyAmountCents: 30000, managementFeeCents: 100000, totalPayableCents: 130000,
      status: 3, generatedAt: new Date(), confirmedAt: new Date(), paidAt: new Date(),
    }});
    const s3 = await p.franchiseSettlement.create({ data: {
      organizationId: orgA.id, agreementId: agA.id, periodMonth: '${M3}',
      grossRevenueCents: 999999, netRevenueCents: 999999, tuitionRevenueCents: 999999, textbookRevenueCents: 0,
      royaltyAmountCents: 99999, managementFeeCents: 0, totalPayableCents: 99999,
      status: 1, generatedAt: new Date(),
    }});
    const s4 = await p.franchiseSettlement.create({ data: {
      organizationId: orgB.id, agreementId: agB.id, periodMonth: '${M1}',
      grossRevenueCents: 50000, netRevenueCents: 50000, tuitionRevenueCents: 40000, textbookRevenueCents: 10000,
      royaltyAmountCents: 5000, managementFeeCents: 50000, totalPayableCents: 55000,
      status: 2, generatedAt: new Date(), confirmedAt: new Date(),
    }});

    // 模拟"单 settlement 触发 → N 行通知"（HQ + 加盟商 + 多收件人 createMany），同 relatedId
    // 预期 timeline 去重后 = 1 条（不是 4 条）
    const anomalyBody = {
      settlementId: s1.id, organizationId: orgA.id,
      orgCode: '${ORG_CODE_A}', orgName: 'M3-A 看板-A-' + stamp,
      periodMonth: '${M1}',
      dimensions: [
        { dimension: 'mom', deltaRate: -0.5, triggered: true },
        { dimension: 'yoy', deltaRate: 0, triggered: false },
      ],
    };
    const anomalyTitle = '加盟商营收异常告警-test-' + stamp;
    const anomalyRelatedId = 'anomaly:' + s1.id;
    const n1 = await p.notification.create({ data: {
      type: 'franchise_revenue_anomaly', title: anomalyTitle, body: anomalyBody,
      relatedType: 'franchise_settlement', relatedId: anomalyRelatedId,
    }});
    // 重复 3 条同 relatedId（模拟 HQ 多财务用户 + 加盟商多 owner）
    await p.notification.createMany({ data: [
      { type: 'franchise_revenue_anomaly', title: anomalyTitle, body: anomalyBody,
        relatedType: 'franchise_settlement', relatedId: anomalyRelatedId },
      { type: 'franchise_revenue_anomaly', title: anomalyTitle, body: anomalyBody,
        relatedType: 'franchise_settlement', relatedId: anomalyRelatedId },
      { type: 'franchise_revenue_anomaly', title: anomalyTitle, body: anomalyBody,
        relatedType: 'franchise_settlement', relatedId: anomalyRelatedId },
    ]});

    // Codex v7 防回归：35 个不同 relatedId（模拟一个月内 35 个 settlement 各告警 1 次）
    // 涉及 35 个不同伪 organizationId，验证 KPI 不被 timeline 30 截断 + anomalyOrgs 用全量
    // 字母序最大（'zzzz-' 前缀），createdAt 设为 N 分钟前；用于 Codex v9 防回归：
    // 若 timeline 按 relatedId 字母序截断，bulk 会占满前 30 把字母序较小的 freshest 挤出
    const now = Date.now();
    const bulkRows = [];
    for (let i = 0; i < 35; i++) {
      bulkRows.push({
        type: 'franchise_revenue_anomaly',
        title: 'bulk-anomaly-' + stamp + '-' + i,
        body: {
          settlementId: 'bulk-' + stamp + '-' + i,
          organizationId: 'bulk-org-' + stamp + '-' + i,
          orgCode: 'BULK_' + i,
          orgName: 'Bulk Org ' + i,
          periodMonth: '${M1}',
          dimensions: [{ dimension: 'mom', deltaRate: -0.3, triggered: true }],
        },
        relatedType: 'franchise_settlement',
        relatedId: 'anomaly:zzzz-bulk-' + stamp + '-' + i,
        createdAt: new Date(now - (i + 10) * 60 * 1000),
      });
    }
    await p.notification.createMany({ data: bulkRows });

    // Codex v9 防回归：字母序最小但 createdAt 最新的告警
    // 旧 distinct + take + orderBy relatedId desc 实现会先把 'zzzz' bulk 排前 30 → freshest 被丢
    // 新 raw SQL 内层 distinct on + 外层 createdAt desc 实现 → freshest 必在 timeline 第 1
    const freshestRelatedId = 'anomaly:aaaa-freshest-' + stamp;
    await p.notification.create({ data: {
      type: 'franchise_revenue_anomaly',
      title: 'freshest-anomaly-' + stamp,
      body: {
        settlementId: 'freshest-' + stamp,
        organizationId: 'freshest-org-' + stamp,
        orgCode: 'FRESH',
        orgName: 'Freshest Org',
        periodMonth: '${M1}',
        dimensions: [{ dimension: 'mom', deltaRate: -0.99, triggered: true }],
      },
      relatedType: 'franchise_settlement',
      relatedId: freshestRelatedId,
      createdAt: new Date(now + 60 * 1000),
    }});

    const hqUser = await p.user.create({ data: {
      username: '${HQ_USER}', passwordHash: pwHash, nickname: 'HQ 财务-' + stamp, status: 1,
      mobile: '13950' + (stamp % 100000),
      userOrganizations: { create: [{ organizationId: '${HQ_ORG_ID}', scopeRole: 'hq_finance' }] },
    }, select: { id: true } });
    const frUser = await p.user.create({ data: {
      username: '${FR_USER}', passwordHash: pwHash, nickname: '加盟商主-' + stamp, status: 1,
      mobile: '13951' + (stamp % 100000),
      userOrganizations: { create: [{ organizationId: orgA.id, scopeRole: 'franchisee_owner' }] },
    }, select: { id: true } });

    console.log(JSON.stringify({
      orgIdA: orgA.id, orgIdB: orgB.id, agIdA: agA.id, agIdB: agB.id,
      s1: s1.id, s2: s2.id, s3: s3.id, s4: s4.id, n1: n1.id,
      hqUserId: hqUser.id, frUserId: frUser.id,
    }));
  `;
  const out = prismaExec(script).trim().split("\n").pop();
  return JSON.parse(out);
}

async function login(page, username, password) {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', username);
  await page.fill('input[type="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
}

async function apiGet(page, url) {
  return page.evaluate(async (u) => {
    const r = await fetch(u);
    let body = null;
    try { body = await r.json(); } catch {}
    return { status: r.status, body };
  }, url);
}

const browser = await chromium.launch({ headless: true });

await (async () => {
try {
  const fx = seedFixture();
  cleanup.orgIdA = fx.orgIdA; cleanup.orgIdB = fx.orgIdB;
  cleanup.agIdA = fx.agIdA; cleanup.agIdB = fx.agIdB;
  cleanup.settlementIds = [fx.s1, fx.s2, fx.s3, fx.s4];
  cleanup.notificationIds = [fx.n1];
  cleanup.userIds = [fx.hqUserId, fx.frUserId];
  ok(`Case0 注入 2 加盟商 + 4 settlement(2/3/1/2) + 1 anomaly notification + 2 测试账号`);

  // ============ Case1-3 + Case6 + pending KPI: HQ 视角主用例 ============
  {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await ctx.newPage();
    await login(page, HQ_USER, PASS);

    const j = await apiGet(page, `/api/admin/franchise/dashboard`);
    if (j.status !== 200) {
      fail(`Case1 期望 200，实际 ${j.status} body=${JSON.stringify(j.body)}`);
    } else if (!j.body?.success) {
      fail(`Case1 body.success=false: ${JSON.stringify(j.body)}`);
    } else {
      const d = j.body.data;
      const kpisOk = Array.isArray(d.kpis) && d.kpis.length === 5;
      const trendOk = Array.isArray(d.revenueTrend) && d.revenueTrend.length === 12;
      const royaltyOk = Array.isArray(d.royaltyBreakdown) && d.royaltyBreakdown.length === 3
        && d.royaltyBreakdown.every((r) => ["royalty", "management_fee", "org_net"].includes(r.key));
      const anomalyOk = Array.isArray(d.anomalyTimeline) && d.anomalyTimeline.length === 30;
      const rangeOk = d.range && typeof d.range.from === "string" && typeof d.range.to === "string"
        && Array.isArray(d.range.months) && d.range.months.length === 12;
      if (kpisOk && trendOk && royaltyOk && anomalyOk && rangeOk) {
        ok(`Case1 HQ 视角 200 + 字段契约 (kpis=${d.kpis.length}, trend=${d.revenueTrend.length}, royalty=${d.royaltyBreakdown.length}, anomaly=${d.anomalyTimeline.length}, range=${d.range.months.length}月)`);
      } else {
        fail(`Case1 字段契约不齐 kpis=${kpisOk} trend=${trendOk} royalty=${royaltyOk} anomaly=${anomalyOk} range=${rangeOk}`);
      }

      // Case2 status=1 不入图
      const m3Slot = d.revenueTrend.find((p) => p.month === M3);
      if (m3Slot && (m3Slot.grossCents > 0 || m3Slot.settlementCount > 0)) {
        fail(`Case2 status=1 入图了！${M3} gross=${m3Slot.grossCents} count=${m3Slot.settlementCount}`);
      } else {
        ok(`Case2 status=1 未污染趋势（${M3} grossCents=${m3Slot?.grossCents ?? "未命中窗口"} count=${m3Slot?.settlementCount ?? 0}）`);
      }

      // Case3 status≥2 入图
      const m1Slot = d.revenueTrend.find((p) => p.month === M1);
      const m2Slot = d.revenueTrend.find((p) => p.month === M2);
      const m1Expected = 100000 + 50000; // A + B
      const m2Expected = 200000; // A only
      if (m1Slot?.grossCents === m1Expected && m2Slot?.grossCents === m2Expected) {
        ok(`Case3 status≥2 入图正确（${M1} gross=${m1Slot.grossCents}=${m1Expected}, ${M2} gross=${m2Slot.grossCents}=${m2Expected}）`);
      } else {
        fail(`Case3 status≥2 入图不匹配 ${M1}=${m1Slot?.grossCents}/期${m1Expected} ${M2}=${m2Slot?.grossCents}/期${m2Expected}`);
      }

      // Case6 Top10 排序
      const topA = d.top10Orgs.find((o) => o.organizationId === fx.orgIdA);
      const topB = d.top10Orgs.find((o) => o.organizationId === fx.orgIdB);
      if (topA && topB && d.top10Orgs.indexOf(topA) < d.top10Orgs.indexOf(topB)) {
        ok(`Case6 Top10 排序正确（A=${topA.totalPayableCents} 列前 B=${topB.totalPayableCents}）`);
      } else {
        fail(`Case6 Top10 排序异常 topA=${JSON.stringify(topA)} topB=${JSON.stringify(topB)}`);
      }

      // Pending KPI 应 ≥1（含 s3）
      const pendingKpi = d.kpis.find((k) => k.key === "pending_settlements");
      if (pendingKpi && Number(pendingKpi.value) >= 1) {
        ok(`Case2b 待确认 KPI 计入 status=1（value=${pendingKpi.value}）`);
      } else {
        fail(`Case2b 待确认 KPI 应 ≥1 实际 ${pendingKpi?.value}`);
      }

      // anomaly timeline 内容契约 + Codex v6 防回归：多收件人 dedup
      const anomaly = d.anomalyTimeline.find((a) => a.organizationId === fx.orgIdA);
      if (anomaly && anomaly.dimensions.some((dim) => dim.triggered && dim.dimension === "mom")) {
        ok(`Case1b anomaly timeline 含 mom triggered 维度（deltaRate=${anomaly.dimensions[0].deltaRate}）`);
      } else {
        fail(`Case1b anomaly timeline 缺 triggered 维度 anomaly=${JSON.stringify(anomaly)}`);
      }

      // Case9 dedup：4 行同 relatedId 的 s1 告警在 timeline 中只占 1 条
      const s1AnomalyCount = d.anomalyTimeline.filter((a) => a.settlementId === fx.s1).length;
      if (s1AnomalyCount === 1) {
        ok(`Case9 多收件人通知按 relatedId 去重正确（s1 4 行 → timeline 占 1 条）`);
      } else {
        fail(`Case9 dedup 失败：s1 期望 timeline 占 1 条 实际 ${s1AnomalyCount}`);
      }

      // Case10 KPI anomaly_count = 全量 distinct（s1 + 35 bulk + 1 freshest = 37，不受 timeline 30 截断）
      const anomalyKpi = d.kpis.find((k) => k.key === "anomaly_count");
      if (anomalyKpi && Number(anomalyKpi.value) === 37) {
        ok(`Case10 KPI anomaly_count = 全量 distinct（${anomalyKpi.value} 条，hint="${anomalyKpi.hint}"）`);
      } else {
        fail(`Case10 KPI anomaly_count 期望 37 实际 ${anomalyKpi?.value}（service 可能仍用 timeline.length 低报）`);
      }

      // Case11 timeline 截断到 30（UI 展示上限），不影响 KPI
      if (d.anomalyTimeline.length === 30) {
        ok(`Case11 timeline 截断到 30 条展示上限（KPI=${anomalyKpi?.value} 不被截断）`);
      } else {
        fail(`Case11 timeline 期望 30 条 实际 ${d.anomalyTimeline.length}`);
      }

      // Case12 anomalyOrgs.size 用全量 distinct（hint "涉 X 家加盟商"）→ bulk 35 + s1 实 org + freshest = 37
      const hintMatch = (anomalyKpi?.hint ?? "").match(/(\d+)/);
      const hintOrgs = hintMatch ? Number(hintMatch[1]) : -1;
      if (hintOrgs === 37) {
        ok(`Case12 anomalyOrgs 用全量 distinct（hint 提取 ${hintOrgs} 家）`);
      } else {
        fail(`Case12 anomalyOrgs 期望 37 家 hint="${anomalyKpi?.hint}" 提取=${hintOrgs}`);
      }

      // Case13 timeline[0] 是 createdAt 最新的告警（freshest 字母序最小但时间最新）
      // 旧 distinct + take + orderBy [relatedId desc] 会按 relatedId 字母倒序取前 30 → 'zzzz' bulk 抢占 → freshest 被丢
      // 新 raw SQL 内层 DISTINCT ON + 外层 ORDER BY createdAt DESC LIMIT 30 → freshest 必在首位
      const firstAnomaly = d.anomalyTimeline[0];
      const freshestSettlementId = 'freshest-' + STAMP;
      if (firstAnomaly?.settlementId === freshestSettlementId) {
        ok(`Case13 timeline[0] = freshest 告警（settlementId=${firstAnomaly.settlementId}，按时间序排不被字母序截断）`);
      } else {
        fail(`Case13 timeline[0] 期望 settlementId=${freshestSettlementId} 实际 ${firstAnomaly?.settlementId}（疑似按 relatedId 字母序截断丢最新）`);
      }
    }

    await ctx.close();
  }

  // ============ Case4 加盟商 403 ============
  {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await ctx.newPage();
    await login(page, FR_USER, PASS);

    const j = await apiGet(page, `/api/admin/franchise/dashboard`);
    if (j.status === 403) {
      ok(`Case4 加盟商账号 → 403（${j.body?.error?.message ?? ""}）`);
    } else {
      fail(`Case4 期望 403 实际 ${j.status} body=${JSON.stringify(j.body)}`);
    }

    await ctx.close();
  }

  // ============ Case5 远期窗口空数据 ============
  {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await ctx.newPage();
    await login(page, HQ_USER, PASS);

    const j = await apiGet(page, `/api/admin/franchise/dashboard?from=2099-01&to=2099-12`);
    if (j.status !== 200) {
      fail(`Case5 期望 200 实际 ${j.status}`);
    } else {
      const d = j.body.data;
      const trendEmpty = d.revenueTrend.every((p) => p.grossCents === 0 && p.settlementCount === 0);
      const top10Empty = d.top10Orgs.length === 0;
      const rangeOk = d.range.from === "2099-01" && d.range.to === "2099-12" && d.range.months.length === 12;
      if (trendEmpty && top10Empty && rangeOk) {
        ok(`Case5 远期窗口安全空数据（trend 全 0、top10=0、range=${d.range.from}~${d.range.to} ${d.range.months.length}月）`);
      } else {
        fail(`Case5 远期窗口异常 trendEmpty=${trendEmpty} top10=${d.top10Orgs.length} range=${JSON.stringify(d.range)}`);
      }
    }

    await ctx.close();
  }

  // ============ Case7/8 非法 payload ============
  {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await ctx.newPage();
    await login(page, HQ_USER, PASS);

    const j1 = await apiGet(page, `/api/admin/franchise/dashboard?from=2099-13&to=2099-12`);
    if (j1.status === 400) {
      ok(`Case7 非法 from=2099-13 被拒（400 ${j1.body?.error?.message ?? ""}）`);
    } else {
      fail(`Case7 期望 400 实际 ${j1.status}`);
    }

    const j2 = await apiGet(page, `/api/admin/franchise/dashboard?from=2099-12&to=2099-01`);
    if (j2.status === 400) {
      ok(`Case8 from>to 被拒（400 ${j2.body?.error?.message ?? ""}）`);
    } else {
      fail(`Case8 期望 400 实际 ${j2.status}`);
    }

    await ctx.close();
  }
} finally {
  await doCleanup();
  await browser.close();
}
})();
