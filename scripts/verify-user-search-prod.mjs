#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证（prod）：用户管理「方案A 服务端搜索/筛选 + 方案B ⌘K 深链高亮」线上生效
//
// 基准经 ssh 从 VPS 容器实时采集（避免硬编码），API/DOM 走 https://ems.ben-le.cn 真实鉴权。
//
// 断言（8 项）：
//   1) status=onboard total == 基准 onboard
//   2) status=disabled total == 基准 disabled，且每行 status=0
//   3) status=all total >= onboard
//   4) keyword=样本昵称片段 → 命中样本用户
//   5) keyword=样本登录名 → 命中样本用户
//   6) roleCode=teacher total == 基准 teacher
//   7) roleCode=sales total == 基准 sales
//   8) 深链 /settings?tab=users&highlight=<id>&q=<username> → 高亮行命中

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();
const VPS = process.env.VPS_SSH ?? "deploy@ems.ben-le.cn";
const VPS_PORT = process.env.VPS_PORT ?? "22";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

// 经 ssh 在 VPS 容器内跑 prisma（DIRECT_URL=superuser，只读巡检）
function prodPrisma(script) {
  const wrapped = `
    const { PrismaClient } = require('@prisma/client');
    const p = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
    (async () => { ${script} await p.$disconnect(); })().catch(e => { console.error(e.message); process.exit(1); });`;
  const b64 = Buffer.from(wrapped).toString("base64");
  return execSync(
    `ssh -p ${VPS_PORT} ${VPS} "docker exec app-claude node -e \\"eval(Buffer.from('${b64}','base64').toString())\\""`,
    { encoding: "utf8" },
  );
}

(async () => {
  const baseline = JSON.parse(prodPrisma(`
    const onboard = await p.user.count({ where: { deletedAt: null } });
    const disabled = await p.user.count({ where: { deletedAt: null, status: 0 } });
    const teacher = await p.user.count({ where: { deletedAt: null, userRoles: { some: { role: { code: 'teacher' } } } } });
    const sales = await p.user.count({ where: { deletedAt: null, userRoles: { some: { role: { code: 'sales' } } } } });
    const sample = await p.user.findFirst({ where: { deletedAt: null }, select: { id: true, nickname: true, username: true }, orderBy: { createdAt: 'desc' } });
    console.log(JSON.stringify({ onboard, disabled, teacher, sales, sample }));
  `).trim());

  note(`prod 基准: onboard=${baseline.onboard} disabled=${baseline.disabled} teacher=${baseline.teacher} sales=${baseline.sales} sample=${baseline.sample.nickname}/${baseline.sample.username}`);

  const browser = await chromium.launch();
  const page = await browser.newPage();

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

  const api = (qs) => page.evaluate(async (q) => {
    const r = await fetch(`/api/users?${q}`);
    return r.json();
  }, qs);

  const r1 = await api("page=1&pageSize=20&status=onboard");
  r1?.meta?.total === baseline.onboard
    ? ok(`1) status=onboard total=${r1.meta.total} == ${baseline.onboard}`)
    : fail(`1) status=onboard total=${r1?.meta?.total} != ${baseline.onboard}`);

  const r2 = await api("page=1&pageSize=100&status=disabled");
  const allDisabled = Array.isArray(r2?.data) && r2.data.every((u) => u.status === 0);
  r2?.meta?.total === baseline.disabled && allDisabled
    ? ok(`2) status=disabled total=${r2.meta.total} == ${baseline.disabled}，每行 status=0`)
    : fail(`2) status=disabled total=${r2?.meta?.total} (期望 ${baseline.disabled}) allStatus0=${allDisabled}`);

  const r3 = await api("page=1&pageSize=20&status=all");
  r3?.meta?.total >= baseline.onboard
    ? ok(`3) status=all total=${r3.meta.total} >= ${baseline.onboard}`)
    : fail(`3) status=all total=${r3?.meta?.total} < ${baseline.onboard}`);

  const kwName = baseline.sample.nickname.slice(0, 2);
  const r4 = await api(`page=1&pageSize=20&status=onboard&keyword=${encodeURIComponent(kwName)}`);
  const hit4 = Array.isArray(r4?.data) && r4.data.some((u) => u.id === baseline.sample.id);
  hit4
    ? ok(`4) keyword="${kwName}" 命中样本 ${baseline.sample.nickname}（total=${r4.meta.total}）`)
    : fail(`4) keyword="${kwName}" 未命中样本（total=${r4?.meta?.total}）`);

  const r5 = await api(`page=1&pageSize=20&status=onboard&keyword=${encodeURIComponent(baseline.sample.username)}`);
  const hit5 = Array.isArray(r5?.data) && r5.data.some((u) => u.id === baseline.sample.id);
  hit5
    ? ok(`5) keyword=登录名 "${baseline.sample.username}" 命中样本（total=${r5.meta.total}）`)
    : fail(`5) keyword=登录名 未命中样本（total=${r5?.meta?.total}）`);

  const r6 = await api("page=1&pageSize=20&status=onboard&roleCode=teacher");
  r6?.meta?.total === baseline.teacher
    ? ok(`6) roleCode=teacher total=${r6.meta.total} == ${baseline.teacher}`)
    : fail(`6) roleCode=teacher total=${r6?.meta?.total} != ${baseline.teacher}`);

  const r7 = await api("page=1&pageSize=20&status=onboard&roleCode=sales");
  r7?.meta?.total === baseline.sales
    ? ok(`7) roleCode=sales total=${r7.meta.total} == ${baseline.sales}`)
    : fail(`7) roleCode=sales total=${r7?.meta?.total} != ${baseline.sales}`);

  const deepUrl = `${BASE}/settings?tab=users&highlight=${encodeURIComponent(baseline.sample.id)}&q=${encodeURIComponent(baseline.sample.username)}`;
  await page.goto(deepUrl);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(1500);
  const highlighted = await page.evaluate(() => {
    const row = document.querySelector('tr.ring-2.ring-primary');
    return row ? { found: true, text: row.textContent?.slice(0, 40) ?? "" } : { found: false };
  });
  highlighted.found
    ? ok(`8) 深链高亮命中「${highlighted.text.trim()}」`)
    : fail(`8) 深链高亮未找到 tr.ring-2.ring-primary`);

  await browser.close();
  console.log(process.exitCode ? "\n❌ 存在失败项" : "\n✅ 全部通过（8/8）");
})().catch((e) => { console.error(e); process.exit(1); });
