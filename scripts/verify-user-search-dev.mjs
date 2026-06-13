#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证（dev）：用户管理「方案A 服务端搜索/筛选 + 方案B ⌘K 深链高亮」
//
// 基于 dev 真实数据基准（探测时刻）：
//   总用户=340，全部在职(left=0)，停用=117，teacher=115，sales=161，斗门井岸校区=63
//   样本用户 莫家豪Moko / username=13537081403
//
// 断言（共 11 项）：
//   A 后端搜索/筛选（走 /api/users 真实鉴权）
//     1) 无筛选 status=onboard → total=340
//     2) status=disabled → total=117（且每行 status=0）
//     3) status=all → total≥340
//     4) keyword=昵称片段 → 命中样本用户
//     5) keyword=登录名 → 命中样本用户（精确登录名）
//     6) roleCode=teacher → total=115
//     7) roleCode=sales → total=161
//     8) campusId=斗门井岸 → total=63
//     9) 分页：page=1 与 page=2 的首行 id 不同
//    10) 组合筛选 role=sales + campus=斗门井岸 → total ≤ min(161,63) 且 >0
//   B 深链高亮（走真实页面 DOM）
//    11) /settings?tab=users&highlight=<id>&q=<username> → 目标行出现且带高亮 ring class

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

function prismaExec(script) {
  const wrapped = `
    const { PrismaClient } = require('@prisma/client');
    const p = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
    (async () => { ${script} await p.$disconnect(); })().catch(e => { console.error(e); process.exit(1); });`;
  const b64 = Buffer.from(wrapped).toString("base64");
  return execSync(`docker exec app-claude node -e "eval(Buffer.from('${b64}','base64').toString())"`, { encoding: "utf8" });
}

(async () => {
  // 0) 动态采集基准（避免硬编码随数据漂移）
  const baseline = JSON.parse(prismaExec(`
    const onboard = await p.user.count({ where: { deletedAt: null } });
    const disabled = await p.user.count({ where: { deletedAt: null, status: 0 } });
    const left = await p.user.count({ where: { deletedAt: { not: null } } });
    const teacher = await p.user.count({ where: { deletedAt: null, userRoles: { some: { role: { code: 'teacher' } } } } });
    const sales = await p.user.count({ where: { deletedAt: null, userRoles: { some: { role: { code: 'sales' } } } } });
    const campus = await p.campus.findFirst({ where: { name: { contains: '斗门井岸' } }, select: { id: true, name: true } })
      || await p.campus.findFirst({ select: { id: true, name: true } });
    const campusCount = await p.user.count({ where: { deletedAt: null, userCampuses: { some: { campusId: campus.id } } } });
    const salesInCampus = await p.user.count({ where: { deletedAt: null, userRoles: { some: { role: { code: 'sales' } } }, userCampuses: { some: { campusId: campus.id } } } });
    const sample = await p.user.findFirst({ where: { deletedAt: null, userRoles: { some: { role: { code: 'sales' } } }, userCampuses: { some: { campusId: campus.id } } }, select: { id: true, nickname: true, username: true } })
      || await p.user.findFirst({ where: { deletedAt: null }, select: { id: true, nickname: true, username: true } });
    console.log(JSON.stringify({ onboard, disabled, left, teacher, sales, campus, campusCount, salesInCampus, sample }));
  `).trim());

  note(`基准: onboard=${baseline.onboard} disabled=${baseline.disabled} left=${baseline.left} teacher=${baseline.teacher} sales=${baseline.sales} ${baseline.campus.name}=${baseline.campusCount} sample=${baseline.sample.nickname}/${baseline.sample.username}`);

  const browser = await chromium.launch();
  const page = await browser.newPage();

  // 登录
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

  // 在已登录页面上下文里请求 API（带 cookie）
  const api = (qs) => page.evaluate(async (q) => {
    const r = await fetch(`/api/users?${q}`);
    return r.json();
  }, qs);

  // ===== A 后端搜索/筛选 =====
  // 1) onboard
  const r1 = await api("page=1&pageSize=20&status=onboard");
  r1?.meta?.total === baseline.onboard
    ? ok(`1) status=onboard total=${r1.meta.total} == ${baseline.onboard}`)
    : fail(`1) status=onboard total=${r1?.meta?.total} != ${baseline.onboard}`);

  // 2) disabled + 每行 status=0
  const r2 = await api("page=1&pageSize=100&status=disabled");
  const allDisabled = Array.isArray(r2?.data) && r2.data.every((u) => u.status === 0);
  r2?.meta?.total === baseline.disabled && allDisabled
    ? ok(`2) status=disabled total=${r2.meta.total} == ${baseline.disabled}，每行 status=0`)
    : fail(`2) status=disabled total=${r2?.meta?.total} (期望 ${baseline.disabled}) allStatus0=${allDisabled}`);

  // 3) all
  const r3 = await api("page=1&pageSize=20&status=all");
  r3?.meta?.total >= baseline.onboard
    ? ok(`3) status=all total=${r3.meta.total} >= ${baseline.onboard}`)
    : fail(`3) status=all total=${r3?.meta?.total} < ${baseline.onboard}`);

  // 4) keyword=昵称片段（取样本昵称前 2 字，剔除非中文/英数风险用整体）
  const kwName = baseline.sample.nickname.slice(0, 2);
  const r4 = await api(`page=1&pageSize=20&status=onboard&keyword=${encodeURIComponent(kwName)}`);
  const hit4 = Array.isArray(r4?.data) && r4.data.some((u) => u.id === baseline.sample.id);
  hit4
    ? ok(`4) keyword="${kwName}" 命中样本用户 ${baseline.sample.nickname}（total=${r4.meta.total}）`)
    : fail(`4) keyword="${kwName}" 未命中样本用户（total=${r4?.meta?.total}）`);

  // 5) keyword=登录名（精确）
  const r5 = await api(`page=1&pageSize=20&status=onboard&keyword=${encodeURIComponent(baseline.sample.username)}`);
  const hit5 = Array.isArray(r5?.data) && r5.data.some((u) => u.id === baseline.sample.id);
  hit5
    ? ok(`5) keyword=登录名 "${baseline.sample.username}" 命中样本用户（total=${r5.meta.total}）`)
    : fail(`5) keyword=登录名 未命中样本（total=${r5?.meta?.total}）`);

  // 6) roleCode=teacher
  const r6 = await api("page=1&pageSize=20&status=onboard&roleCode=teacher");
  r6?.meta?.total === baseline.teacher
    ? ok(`6) roleCode=teacher total=${r6.meta.total} == ${baseline.teacher}`)
    : fail(`6) roleCode=teacher total=${r6?.meta?.total} != ${baseline.teacher}`);

  // 7) roleCode=sales
  const r7 = await api("page=1&pageSize=20&status=onboard&roleCode=sales");
  r7?.meta?.total === baseline.sales
    ? ok(`7) roleCode=sales total=${r7.meta.total} == ${baseline.sales}`)
    : fail(`7) roleCode=sales total=${r7?.meta?.total} != ${baseline.sales}`);

  // 8) campusId
  const r8 = await api(`page=1&pageSize=20&status=onboard&campusId=${baseline.campus.id}`);
  r8?.meta?.total === baseline.campusCount
    ? ok(`8) campusId=${baseline.campus.name} total=${r8.meta.total} == ${baseline.campusCount}`)
    : fail(`8) campusId total=${r8?.meta?.total} != ${baseline.campusCount}`);

  // 9) 分页：page1 vs page2 首行 id 不同
  const p1 = await api("page=1&pageSize=20&status=onboard");
  const p2 = await api("page=2&pageSize=20&status=onboard");
  const id1 = p1?.data?.[0]?.id, id2 = p2?.data?.[0]?.id;
  id1 && id2 && id1 !== id2
    ? ok(`9) 分页生效：page1 首行 ${id1.slice(-6)} ≠ page2 首行 ${id2.slice(-6)}`)
    : fail(`9) 分页异常：page1=${id1} page2=${id2}`);

  // 10) 组合 role=sales + campus
  const r10 = await api(`page=1&pageSize=20&status=onboard&roleCode=sales&campusId=${baseline.campus.id}`);
  const t10 = r10?.meta?.total;
  t10 === baseline.salesInCampus && t10 > 0 && t10 <= Math.min(baseline.sales, baseline.campusCount)
    ? ok(`10) 组合 role=sales+campus total=${t10} == ${baseline.salesInCampus}（≤min(${baseline.sales},${baseline.campusCount})）`)
    : fail(`10) 组合筛选 total=${t10} 期望 ${baseline.salesInCampus}`);

  // ===== B 深链高亮 =====
  const deepUrl = `${BASE}/settings?tab=users&highlight=${encodeURIComponent(baseline.sample.id)}&q=${encodeURIComponent(baseline.sample.username)}`;
  await page.goto(deepUrl);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  // 等待用户表渲染目标行
  await page.waitForTimeout(1200);
  const highlighted = await page.evaluate(() => {
    const row = document.querySelector('tr.ring-2.ring-primary');
    if (!row) return { found: false };
    return { found: true, text: row.textContent?.slice(0, 40) ?? "" };
  });
  highlighted.found
    ? ok(`11) 深链高亮：命中高亮行「${highlighted.text.trim()}」`)
    : fail(`11) 深链高亮：未找到 tr.ring-2.ring-primary 高亮行`);

  await browser.close();

  console.log(process.exitCode ? "\n❌ 存在失败项" : "\n✅ 全部通过（11/11）");
})().catch((e) => { console.error(e); process.exit(1); });
