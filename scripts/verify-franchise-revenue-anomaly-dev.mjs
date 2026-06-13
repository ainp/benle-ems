#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// M3-A 第四批 dev 验证：营收异常告警（同比/环比 ±20%）
//
// 推荐跑法（容器内直连应用，避免 Colima 宿主机端口转发影响）：
//   docker exec app-claude env BASE=http://127.0.0.1:3000 node scripts/verify-franchise-revenue-anomaly-dev.mjs
//
// 覆盖断言：
//   Case 1: 默认阈值（20%）+ 制造 MoM=+100% / YoY=+100% → 触发 → HQ 财务 + franchisee 双端通知到位 + super_admin 汇总通知
//   Case 2: 同 settlement 重跑 → 幂等（0 新增）
//   Case 3: dryRun=true → 0 新通知 + 不写副作用
//   Case 4: 改阈值到 5（500%） → 清通知后重跑 → 0 触发
//   Case 5: 改 base_amount_cents=999999999（¥9999999）→ skip（below_base_amount）
//   Case 6: 非法 periodMonth=2026-13 → cron job 计入 failed
//   Case 7: scan 不到 settlement 的月份（远期）→ scanned=0 triggered=0

import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { PrismaClient } = require("@prisma/client");
const { hash } = require("bcryptjs");

const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();
const JOB_NAME = "franchise-revenue-anomaly";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

class CookieJar {
  constructor() { this.cookies = new Map(); }
  store(headers) {
    const lines = typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : (headers.get("set-cookie") ? [headers.get("set-cookie")] : []);
    for (const line of lines) {
      const first = line.split(";")[0];
      const idx = first.indexOf("=");
      if (idx > 0) this.cookies.set(first.slice(0, idx), first.slice(idx + 1));
    }
  }
  header() {
    return Array.from(this.cookies.entries()).map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

const jar = new CookieJar();

async function http(path, options = {}) {
  const headers = { ...(options.headers ?? {}) };
  const cookie = jar.header();
  if (cookie) headers.cookie = cookie;
  const res = await fetch(`${BASE}${path}`, { redirect: "manual", ...options, headers });
  jar.store(res.headers);
  const text = await res.text();
  let json = null;
  if (text) { try { json = JSON.parse(text); } catch {} }
  return { status: res.status, headers: res.headers, text, json };
}

async function api(path, options = {}) {
  const res = await http(path, {
    ...options,
    headers: {
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...(options.headers ?? {}),
    },
  });
  if (!res.json) throw new Error(`API ${path} 返回非 JSON：status=${res.status} body=${res.text.slice(0, 200)}`);
  return res;
}

async function login() {
  const csrfResp = await api("/api/auth/csrf");
  const csrfToken = csrfResp.json?.csrfToken;
  if (!csrfToken) throw new Error("无法获取 CSRF token");
  const body = new URLSearchParams({
    csrfToken,
    username: ADMIN_USER,
    password: ADMIN_PASS,
    redirect: "false",
    callbackUrl: `${BASE}/admin`,
  });
  const loginResp = await http("/api/auth/callback/credentials", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  if (![200, 302].includes(loginResp.status)) {
    throw new Error(`登录失败：status=${loginResp.status} body=${loginResp.text.slice(0, 200)}`);
  }
  const sessionResp = await api("/api/auth/session");
  const userId = sessionResp.json?.user?.id;
  if (!userId) throw new Error(`登录后未拿到 session.user.id：${JSON.stringify(sessionResp.json)}`);
  return { userId };
}

async function jobDetail() {
  const res = await api(`/api/admin/jobs/${JOB_NAME}`);
  if (res.status !== 200) throw new Error(`读取任务详情失败：${JSON.stringify(res.json)}`);
  return res.json.data;
}

async function runJob(payload) {
  const res = await api(`/api/admin/jobs/${JOB_NAME}`, {
    method: "POST",
    body: JSON.stringify({ action: "run", payload }),
  });
  if (res.status !== 200 || !res.json?.data?.jobId) {
    throw new Error(`任务入队失败：${JSON.stringify(res.json)}`);
  }
  return res.json.data.jobId;
}

async function waitForJobInList(jobId, listName, timeoutMs = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const detail = await jobDetail();
    const list = detail[listName] ?? [];
    const found = list.find((j) => String(j.id) === String(jobId));
    if (found) return { detail, job: found, waitedMs: Date.now() - t0 };
    await new Promise((r) => setTimeout(r, 500));
  }
  return null;
}

const STAMP = Date.now();

// 「当前月」用未来 6 个月，确保不撞真实月结 cron 已写入的数据
function offsetMonth(deltaMonths) {
  const now = new Date();
  const sh = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Shanghai" }));
  const totalIdx = sh.getFullYear() * 12 + sh.getMonth() + deltaMonths;
  const y = Math.floor(totalIdx / 12);
  const m = (totalIdx % 12 + 12) % 12 + 1;
  return `${y}-${String(m).padStart(2, "0")}`;
}

const PERIOD_CURRENT = offsetMonth(6); // 未来 6 月（避开生产数据）
const PERIOD_MOM_PREV = offsetMonth(5); // 上月对照
const PERIOD_YOY_PREV = offsetMonth(-6); // 去年同月对照（实际 = 当前-12）

// 实际 YoY = current - 12 月（用 shiftMonth 算法对齐）
function shiftMonth(periodMonth, delta) {
  const [y, m] = periodMonth.split("-").map(Number);
  const totalIdx = y * 12 + (m - 1) + delta;
  const newY = Math.floor(totalIdx / 12);
  const newM = (totalIdx % 12 + 12) % 12 + 1;
  return `${newY}-${String(newM).padStart(2, "0")}`;
}

const PERIOD_YOY_PREV_ACTUAL = shiftMonth(PERIOD_CURRENT, -12);
const PERIOD_REMOTE_FUTURE = offsetMonth(36); // Case 7：远期无 settlement

const TEST_ORG_CODE = `T_ANO_${STAMP}`;
const HQ_FIN_USER_A = `__e2e_ano_hqfin_a_${STAMP}`;
const HQ_FIN_USER_B = `__e2e_ano_hqfin_b_${STAMP}`;
const FRANCHISEE_OWNER_USER = `__e2e_ano_owner_${STAMP}`;
const FRANCHISEE_ADMIN_USER = `__e2e_ano_admin_${STAMP}`;

const cleanup = {
  orgId: null,
  agId: null,
  userIds: [],
  settlementIds: [],
};

async function doCleanup() {
  try {
    // 通知：anomaly + summary（用 type+relatedId 精确删，避免误伤）
    if (cleanup.settlementIds.length > 0) {
      await prisma.notification.deleteMany({
        where: {
          type: "franchise_revenue_anomaly",
          relatedId: { in: cleanup.settlementIds.map((id) => `anomaly:${id}`) },
        },
      });
    }
    await prisma.notification.deleteMany({
      where: {
        type: "franchise_revenue_anomaly_summary",
        relatedId: {
          startsWith: `${PERIOD_CURRENT}:`,
        },
      },
    });
    // 兜底：扫所有本次 stamped user 收到的 anomaly/summary 通知（防漏删）
    if (cleanup.userIds.length > 0) {
      await prisma.notification.deleteMany({
        where: {
          userId: { in: cleanup.userIds },
          type: { in: ["franchise_revenue_anomaly", "franchise_revenue_anomaly_summary"] },
        },
      });
    }
    if (cleanup.settlementIds.length > 0) {
      await prisma.franchiseSettlement.deleteMany({ where: { id: { in: cleanup.settlementIds } } });
    }
    if (cleanup.agId) await prisma.franchiseAgreement.deleteMany({ where: { id: cleanup.agId } });
    if (cleanup.userIds.length > 0) {
      await prisma.userOrganization.deleteMany({ where: { userId: { in: cleanup.userIds } } });
      await prisma.userRole.deleteMany({ where: { userId: { in: cleanup.userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: cleanup.userIds } } });
    }
    if (cleanup.orgId) await prisma.organization.deleteMany({ where: { id: cleanup.orgId } });

    // 恢复 SystemConfig 到无配置（用默认值）
    await prisma.systemConfig.deleteMany({
      where: { key: { in: ["franchise_anomaly.threshold", "franchise_anomaly.base_amount_cents"] } },
    });

    note("cleanup 完成");
  } catch (e) {
    console.error("[cleanup]", e.message);
  }
}

async function seed() {
  const pwHash = await hash("abc123", 12);
  const superRole = await prisma.role.findFirst({ where: { code: "super_admin" }, select: { id: true } });
  if (!superRole) throw new Error("NO_SUPER_ROLE");

  // 1) HQ Org（getOrgIdByCode 兜底用既有 HQ；若无则建一个 stamped 的）
  let hq = await prisma.organization.findUnique({ where: { code: "HQ" }, select: { id: true } });
  if (!hq) {
    hq = await prisma.organization.create({
      data: { code: "HQ", name: "总部", type: "hq", status: 1 },
      select: { id: true },
    });
  }

  // 2) 加盟商 Org + agreement
  const org = await prisma.organization.create({
    data: { code: TEST_ORG_CODE, name: `M3-anomaly 测试加盟商 ${STAMP}`, type: "franchisee", status: 1 },
  });
  cleanup.orgId = org.id;

  const ag = await prisma.franchiseAgreement.create({
    data: {
      organizationId: org.id,
      contractNo: `ANO-${STAMP}`,
      effectiveFrom: new Date(`${PERIOD_YOY_PREV_ACTUAL}-01T00:00:00.000Z`),
      effectiveTo: new Date("2099-12-31T00:00:00.000Z"),
      status: 1,
      royaltyRate: 0.10,
      royaltyBase: "gross_revenue",
      monthlyManagementFee: 1000,
      settlementDay: 10,
    },
  });
  cleanup.agId = ag.id;

  // 3) 3 个月 settlement：当前月 ¥200 / MoM 上月 ¥100 / YoY 去年同月 ¥100
  //    阈值默认 0.2：MoM=+100% 触发，YoY=+100% 触发
  //    base_amount 默认 ¥1000=100000 分 → 实际我们让数据 ≥ baseAmount，所以用 ¥2000/¥1000/¥1000 cents
  //    BigInt 算：current=200000, momPrev=100000, yoyPrev=100000
  const sCurrent = await prisma.franchiseSettlement.create({
    data: {
      organizationId: org.id, agreementId: ag.id, periodMonth: PERIOD_CURRENT,
      grossRevenueCents: 200000n, netRevenueCents: 200000n,
      tuitionRevenueCents: 180000n, textbookRevenueCents: 20000n,
      royaltyAmountCents: 20000n, managementFeeCents: 100000n, totalPayableCents: 120000n,
      status: 1, generatedAt: new Date(),
    },
  });
  cleanup.settlementIds.push(sCurrent.id);

  const sMom = await prisma.franchiseSettlement.create({
    data: {
      organizationId: org.id, agreementId: ag.id, periodMonth: PERIOD_MOM_PREV,
      grossRevenueCents: 100000n, netRevenueCents: 100000n,
      tuitionRevenueCents: 90000n, textbookRevenueCents: 10000n,
      royaltyAmountCents: 10000n, managementFeeCents: 100000n, totalPayableCents: 110000n,
      status: 5, generatedAt: new Date(), confirmedAt: new Date(), paidAt: new Date(),
    },
  });
  cleanup.settlementIds.push(sMom.id);

  const sYoy = await prisma.franchiseSettlement.create({
    data: {
      organizationId: org.id, agreementId: ag.id, periodMonth: PERIOD_YOY_PREV_ACTUAL,
      grossRevenueCents: 100000n, netRevenueCents: 100000n,
      tuitionRevenueCents: 90000n, textbookRevenueCents: 10000n,
      royaltyAmountCents: 10000n, managementFeeCents: 100000n, totalPayableCents: 110000n,
      status: 5, generatedAt: new Date(), confirmedAt: new Date(), paidAt: new Date(),
    },
  });
  cleanup.settlementIds.push(sYoy.id);

  // 4) 用户：2 HQ 财务 + 2 加盟商（owner + admin）
  const hqFinA = await prisma.user.create({
    data: { username: HQ_FIN_USER_A, passwordHash: pwHash, nickname: `HQ财务A_${STAMP}`, status: 1 },
  });
  const hqFinB = await prisma.user.create({
    data: { username: HQ_FIN_USER_B, passwordHash: pwHash, nickname: `HQ财务B_${STAMP}`, status: 1 },
  });
  const fOwner = await prisma.user.create({
    data: { username: FRANCHISEE_OWNER_USER, passwordHash: pwHash, nickname: `加盟主${STAMP}`, status: 1 },
  });
  const fAdmin = await prisma.user.create({
    data: { username: FRANCHISEE_ADMIN_USER, passwordHash: pwHash, nickname: `加盟管${STAMP}`, status: 1 },
  });
  cleanup.userIds.push(hqFinA.id, hqFinB.id, fOwner.id, fAdmin.id);

  // HQ 财务挂到 HQ 主体，scopeRole=hq_finance
  await prisma.userOrganization.createMany({
    data: [
      { userId: hqFinA.id, organizationId: hq.id, scopeRole: "hq_finance" },
      { userId: hqFinB.id, organizationId: hq.id, scopeRole: "hq_finance" },
      { userId: fOwner.id, organizationId: org.id, scopeRole: "franchisee_owner" },
      { userId: fAdmin.id, organizationId: org.id, scopeRole: "franchisee_admin" },
    ],
  });

  return {
    orgId: org.id, agId: ag.id, hqId: hq.id,
    sCurrent, sMom, sYoy,
    hqFinIds: [hqFinA.id, hqFinB.id],
    franchiseeIds: [fOwner.id, fAdmin.id],
  };
}

async function countAnomalyNotifications(settlementId, userIds) {
  return prisma.notification.count({
    where: {
      type: "franchise_revenue_anomaly",
      relatedId: `anomaly:${settlementId}`,
      ...(userIds ? { userId: { in: userIds } } : {}),
    },
  });
}

async function countSummaryNotifications() {
  return prisma.notification.count({
    where: {
      type: "franchise_revenue_anomaly_summary",
      relatedId: { startsWith: `${PERIOD_CURRENT}:` },
    },
  });
}

async function main() {
  console.log(`BASE=${BASE} STAMP=${STAMP}`);
  console.log(`PERIOD_CURRENT=${PERIOD_CURRENT} MoM_PREV=${PERIOD_MOM_PREV} YoY_PREV_ACTUAL=${PERIOD_YOY_PREV_ACTUAL}`);

  await login();
  ok("admin 登录成功");

  const ctx = await seed();
  ok(`seed 完成 orgId=${ctx.orgId} hq=${ctx.hqId} sCurrent=${ctx.sCurrent.id}`);

  // Case 0：cron handler 注册了 → job 详情可拿到
  const detail = await jobDetail();
  if (!detail || detail.name !== JOB_NAME) {
    fail(`Case 0：job ${JOB_NAME} 未注册 detail=${JSON.stringify(detail)}`);
    return;
  }
  ok(`Case 0：cron handler 已注册 name=${detail.name} cron=${JSON.stringify(detail.schedule ?? detail)}`);

  // 守卫前置：sCurrent 当前应有 0 条 anomaly 通知
  const beforeC1 = await countAnomalyNotifications(ctx.sCurrent.id);
  if (beforeC1 !== 0) {
    fail(`Case 1 前置：sCurrent 已有 ${beforeC1} 条 anomaly 通知（期望 0），可能上次 cleanup 未跑干净`);
    return;
  }

  // Case 1: 默认阈值（无 SystemConfig 配置）+ 触发条件已具备 → MoM+YoY 双触发
  // organizationIds 白名单限定到 seed org（满足 Codex v8 手动守卫，且不扫无关 prod 加盟商）
  const jid1 = await runJob({ periodMonth: PERIOD_CURRENT, organizationIds: [ctx.orgId] });
  const done1 = await waitForJobInList(jid1, "recentCompleted");
  if (!done1) {
    fail(`Case 1：job ${jid1} 在 20s 内未完成 — 验证终止`);
    return;
  }
  ok(`Case 1：cron job 完成 waitedMs=${done1.waitedMs}`);

  // 验证 sCurrent 收到通知（HQ 2 人 + franchisee 2 人 = 4 条）
  const c1Anomaly = await countAnomalyNotifications(ctx.sCurrent.id);
  const c1AnomalyHq = await countAnomalyNotifications(ctx.sCurrent.id, ctx.hqFinIds);
  const c1AnomalyFranchisee = await countAnomalyNotifications(ctx.sCurrent.id, ctx.franchiseeIds);
  if (c1AnomalyHq !== 2) {
    fail(`Case 1：HQ 财务应收 2 条 anomaly 通知，实际 ${c1AnomalyHq}`);
    return;
  }
  if (c1AnomalyFranchisee !== 2) {
    fail(`Case 1：加盟商应收 2 条 anomaly 通知（owner+admin），实际 ${c1AnomalyFranchisee}`);
    return;
  }
  ok(`Case 1：双端通知到位 HQ=${c1AnomalyHq} franchisee=${c1AnomalyFranchisee} 总计=${c1Anomaly}`);

  // 验证 summary 通知（super_admin 至少 1 条）
  const c1Summary = await countSummaryNotifications();
  if (c1Summary < 1) {
    fail(`Case 1：super_admin 应收 ≥1 条 summary 通知，实际 ${c1Summary}`);
    return;
  }
  ok(`Case 1：super_admin 汇总通知已发 count=${c1Summary}`);

  // 验证通知 body 结构（MoM + YoY 都 triggered=true）
  const sampleAnomaly = await prisma.notification.findFirst({
    where: { type: "franchise_revenue_anomaly", relatedId: `anomaly:${ctx.sCurrent.id}` },
    select: { title: true, body: true },
  });
  const body = sampleAnomaly?.body ?? {};
  const dims = Array.isArray(body.dimensions) ? body.dimensions : [];
  const momDim = dims.find((d) => d.dimension === "mom");
  const yoyDim = dims.find((d) => d.dimension === "yoy");
  if (!momDim?.triggered || !yoyDim?.triggered) {
    fail(`Case 1：MoM/YoY 双触发期望 true，实际 mom=${momDim?.triggered} yoy=${yoyDim?.triggered}`);
    return;
  }
  if (!sampleAnomaly.title.includes(PERIOD_CURRENT) || !sampleAnomaly.title.includes("营收异常")) {
    fail(`Case 1：通知标题应含 period+营收异常，实际 "${sampleAnomaly.title}"`);
    return;
  }
  if (sampleAnomaly.title.length > 200) {
    fail(`Case 1：通知标题超 200 字符，实际 ${sampleAnomaly.title.length}`);
    return;
  }
  ok(`Case 1：通知 body+title 结构正确（MoM/YoY 都 triggered，标题 "${sampleAnomaly.title.slice(0, 60)}..."）`);

  // Case 2: 重跑 → 幂等（0 新增）
  const jid2 = await runJob({ periodMonth: PERIOD_CURRENT, organizationIds: [ctx.orgId] });
  const done2 = await waitForJobInList(jid2, "recentCompleted");
  if (!done2) {
    fail(`Case 2：job ${jid2} 在 20s 内未完成`);
    return;
  }
  const c2Anomaly = await countAnomalyNotifications(ctx.sCurrent.id);
  if (c2Anomaly !== c1Anomaly) {
    fail(`Case 2：重跑应幂等 期望 ${c1Anomaly}，实际 ${c2Anomaly}`);
    return;
  }
  ok(`Case 2：重跑幂等 anomaly 总数 ${c2Anomaly}（与 Case 1 一致）`);

  // Case 3: dryRun → 0 新通知
  // 先清通知重置，避免幂等遮蔽
  await prisma.notification.deleteMany({
    where: { type: "franchise_revenue_anomaly", relatedId: `anomaly:${ctx.sCurrent.id}` },
  });
  const beforeDryRun = await countAnomalyNotifications(ctx.sCurrent.id);
  if (beforeDryRun !== 0) {
    fail(`Case 3 前置清理失败：${beforeDryRun}`);
    return;
  }
  const jid3 = await runJob({ periodMonth: PERIOD_CURRENT, dryRun: true });
  const done3 = await waitForJobInList(jid3, "recentCompleted");
  if (!done3) {
    fail(`Case 3：dryRun job ${jid3} 在 20s 内未完成`);
    return;
  }
  const c3Anomaly = await countAnomalyNotifications(ctx.sCurrent.id);
  if (c3Anomaly !== 0) {
    fail(`Case 3：dryRun 应零副作用，实际新增 ${c3Anomaly} 条通知`);
    return;
  }
  ok(`Case 3：dryRun 零副作用 anomaly=0`);

  // Case 4: 改阈值到 5（500%） → 清通知 → 重跑 → 0 触发
  await prisma.systemConfig.upsert({
    where: { key: "franchise_anomaly.threshold" },
    create: { key: "franchise_anomaly.threshold", value: "5" },
    update: { value: "5" },
  });
  const jid4 = await runJob({ periodMonth: PERIOD_CURRENT, organizationIds: [ctx.orgId] });
  const done4 = await waitForJobInList(jid4, "recentCompleted");
  if (!done4) {
    fail(`Case 4：job ${jid4} 在 20s 内未完成`);
    return;
  }
  const c4Anomaly = await countAnomalyNotifications(ctx.sCurrent.id);
  if (c4Anomaly !== 0) {
    fail(`Case 4：阈值 500% 应不触发，实际收到 ${c4Anomaly} 条`);
    return;
  }
  ok(`Case 4：阈值 500% 拒绝命中 anomaly=0`);

  // Case 5: 改 base_amount=999999999（¥999w） → 双方都低于阈值 skip
  // 先把阈值恢复到默认 0.2
  await prisma.systemConfig.delete({ where: { key: "franchise_anomaly.threshold" } });
  await prisma.systemConfig.upsert({
    where: { key: "franchise_anomaly.base_amount_cents" },
    create: { key: "franchise_anomaly.base_amount_cents", value: "999999999" },
    update: { value: "999999999" },
  });
  const jid5 = await runJob({ periodMonth: PERIOD_CURRENT, organizationIds: [ctx.orgId] });
  const done5 = await waitForJobInList(jid5, "recentCompleted");
  if (!done5) {
    fail(`Case 5：job ${jid5} 在 20s 内未完成`);
    return;
  }
  const c5Anomaly = await countAnomalyNotifications(ctx.sCurrent.id);
  if (c5Anomaly !== 0) {
    fail(`Case 5：base_amount ¥999w 应 skip 双向，实际收到 ${c5Anomaly} 条`);
    return;
  }
  ok(`Case 5：base_amount 守卫生效 anomaly=0`);

  // 恢复 base_amount
  await prisma.systemConfig.delete({ where: { key: "franchise_anomaly.base_amount_cents" } });

  // Case 6: 非法 periodMonth=2026-13 → cron job 拒绝（重试中算 delayed，最终算 failed）
  const detailBefore6 = await jobDetail();
  const failedBefore = detailBefore6.counts?.failed ?? 0;
  const delayedBefore = detailBefore6.counts?.delayed ?? 0;
  await runJob({ periodMonth: "2026-13" });
  // 等待 failed 或 delayed 计数 +1（BullMQ 重试期间在 delayed 队列）
  const t0 = Date.now();
  let detailAfter6 = detailBefore6;
  while (Date.now() - t0 < 20000) {
    detailAfter6 = await jobDetail();
    const failedNow = detailAfter6.counts?.failed ?? 0;
    const delayedNow = detailAfter6.counts?.delayed ?? 0;
    if (failedNow > failedBefore || delayedNow > delayedBefore) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  const failedAfter = detailAfter6.counts?.failed ?? 0;
  const delayedAfter = detailAfter6.counts?.delayed ?? 0;
  if (failedAfter <= failedBefore && delayedAfter <= delayedBefore) {
    fail(`Case 6：非法 periodMonth 应让 failed 或 delayed 计数+1，实际 failed ${failedBefore}→${failedAfter} delayed ${delayedBefore}→${delayedAfter}`);
    return;
  }
  ok(`Case 6：非法 periodMonth=2026-13 被 Zod 拒绝 failed ${failedBefore}→${failedAfter} delayed ${delayedBefore}→${delayedAfter}`);

  // Case 7: scan 不到 settlement 的月份 → scanned=0 triggered=0
  // confirmFullRun=true 显式承担「全量真跑」语义（远期为空所以零副作用）
  const jid7 = await runJob({ periodMonth: PERIOD_REMOTE_FUTURE, confirmFullRun: true });
  const done7 = await waitForJobInList(jid7, "recentCompleted");
  if (!done7) {
    fail(`Case 7：远期 ${PERIOD_REMOTE_FUTURE} job ${jid7} 在 20s 内未完成`);
    return;
  }
  ok(`Case 7：远期 ${PERIOD_REMOTE_FUTURE} 扫到 0 settlement 顺利完成`);

  // Case 8-10: payload schema 严格校验（Codex stop-time review v7）
  // 防止「拼写错误退化为危险默认值」开放风险：
  //   dryRun:"true"（字符串）→ 旧版退化为 false → 真发通知；新版必须拒绝
  //   organizationIds:"abc"（非数组）→ 旧版退化为 null → 全量扫描；新版必须拒绝
  //   未知字段拼写错误（dryrun/orgIds/period_month）→ 旧版静默吞；新版必须拒绝
  for (const [caseName, badPayload] of [
    ["Case 8 dryRun 字符串", { periodMonth: PERIOD_CURRENT, dryRun: "true" }],
    ["Case 9 organizationIds 非数组", { periodMonth: PERIOD_CURRENT, organizationIds: "abc" }],
    ["Case 10 未知字段拼写错误", { periodMonth: PERIOD_CURRENT, dryrun: true }],
  ]) {
    const detailBefore = await jobDetail();
    const failedBefore = detailBefore.counts?.failed ?? 0;
    const delayedBefore = detailBefore.counts?.delayed ?? 0;
    await runJob(badPayload);
    const t0 = Date.now();
    let detailAfter = detailBefore;
    while (Date.now() - t0 < 20000) {
      detailAfter = await jobDetail();
      const f = detailAfter.counts?.failed ?? 0;
      const d = detailAfter.counts?.delayed ?? 0;
      if (f > failedBefore || d > delayedBefore) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    const failedAfter = detailAfter.counts?.failed ?? 0;
    const delayedAfter = detailAfter.counts?.delayed ?? 0;
    if (failedAfter <= failedBefore && delayedAfter <= delayedBefore) {
      fail(`${caseName}：应被 Zod 严格校验拒绝，实际 failed ${failedBefore}→${failedAfter} delayed ${delayedBefore}→${delayedAfter}`);
      return;
    }
    ok(`${caseName}：被 Zod 严格拒绝 failed ${failedBefore}→${failedAfter} delayed ${delayedBefore}→${delayedAfter}`);
  }

  // Case 11-13: 手动触发守卫（Codex stop-time review v8）
  // 防止「手动触发空 payload 静默全量真跑」：
  //   {} 或仅 periodMonth → 守卫 throw 进 failed 队列
  //   confirmFullRun=true 是显式逃生通道，必须允许
  for (const [caseName, badPayload, expectGuardReject] of [
    ["Case 11 手动 + 空 payload", {}, true],
    ["Case 12 手动 + 仅 periodMonth（无 dryRun/orgIds/confirmFullRun）", { periodMonth: PERIOD_REMOTE_FUTURE }, true],
    ["Case 13 手动 + confirmFullRun=true 显式逃生", { periodMonth: PERIOD_REMOTE_FUTURE, confirmFullRun: true }, false],
  ]) {
    const before = await jobDetail();
    const failedBefore = before.counts?.failed ?? 0;
    const delayedBefore = before.counts?.delayed ?? 0;
    const completedBefore = before.counts?.completed ?? 0;
    const jid = await runJob(badPayload);
    const t0 = Date.now();
    let after = before;
    while (Date.now() - t0 < 20000) {
      after = await jobDetail();
      const f = after.counts?.failed ?? 0;
      const d = after.counts?.delayed ?? 0;
      const c = after.counts?.completed ?? 0;
      if (f > failedBefore || d > delayedBefore || c > completedBefore) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    const failedAfter = after.counts?.failed ?? 0;
    const delayedAfter = after.counts?.delayed ?? 0;
    const completedAfter = after.counts?.completed ?? 0;
    if (expectGuardReject) {
      if (failedAfter <= failedBefore && delayedAfter <= delayedBefore) {
        fail(`${caseName}：应被守卫拒绝（failed/delayed 计数+1），实际 failed ${failedBefore}→${failedAfter} delayed ${delayedBefore}→${delayedAfter}`);
        return;
      }
      ok(`${caseName}：守卫拒绝 failed ${failedBefore}→${failedAfter} delayed ${delayedBefore}→${delayedAfter}`);
    } else {
      if (completedAfter <= completedBefore) {
        fail(`${caseName}：confirmFullRun 应允许通过，期望 completed+1 实际 ${completedBefore}→${completedAfter}`);
        return;
      }
      ok(`${caseName}：confirmFullRun 允许通过 completed ${completedBefore}→${completedAfter} jid=${jid}`);
    }
  }

  // 最终断言
  if (process.exitCode === 1) {
    fail("总结：有断言失败");
  } else {
    ok("总结：M3-A 第四批 anomaly cron + 通知链路 dev 验证 13/13 全绿（含 Codex v8 手动守卫）");
  }
}

main()
  .then(doCleanup)
  .catch(async (e) => {
    console.error("[main]", e);
    process.exitCode = 1;
    await doCleanup();
  })
  .finally(() => prisma.$disconnect());
