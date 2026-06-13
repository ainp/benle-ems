import { adminPass } from "./lib/test-creds.mjs";
/**
 * prod 验证：用户管理「状态」双维度拆分（在职 employment + 账号 account）
 * 基准经 ssh 在 VPS 容器内跑 prisma（只读）；API/DOM 走 https://ems.ben-le.cn 真实鉴权。
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();
const VPS = process.env.VPS_SSH ?? "deploy@ems.ben-le.cn";
const VPS_PORT = process.env.VPS_PORT ?? "22";

let pass = 0, failed = 0;
const ok = (m) => { console.log(`✅ ${m}`); pass++; };
const fail = (m) => { console.log(`❌ ${m}`); failed++; };
const note = (m) => console.log(`ℹ️  ${m}`);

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
  const b = JSON.parse(prodPrisma(`
    const onboard = await p.user.count({ where: { deletedAt: null } });
    const disabled = await p.user.count({ where: { deletedAt: null, status: 0 } });
    const active = await p.user.count({ where: { deletedAt: null, status: 1 } });
    const left = await p.user.count({ where: { deletedAt: { not: null } } });
    const all = await p.user.count();
    const stopped = await p.user.findFirst({ where: { deletedAt: null, status: 0 }, select: { id: true, nickname: true, username: true } });
    console.log(JSON.stringify({ onboard, disabled, active, left, all, stopped }));
  `).trim());
  note(`prod 基准: onboard=${b.onboard} (启用=${b.active}/停用=${b.disabled}) left=${b.left} all=${b.all} 停用样本=${b.stopped?.nickname}/${b.stopped?.username}`);

  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 20000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});

  const api = (qs) => page.evaluate(async (q) => (await fetch(`/api/users?${q}`)).json(), qs);

  // A 双维度
  const a1 = await api("page=1&pageSize=20&employment=onboard&account=all");
  a1?.meta?.total === b.onboard ? ok(`A1 onboard+all total=${a1.meta.total} == ${b.onboard}`) : fail(`A1 total=${a1?.meta?.total} != ${b.onboard}（登录是否成功？）`);
  const a2 = await api("page=1&pageSize=500&employment=onboard&account=disabled");
  const a2ok = a2?.meta?.total === b.disabled && a2.data.every((u) => u.status === 0 && !u.deletedAt);
  a2ok ? ok(`A2 onboard+disabled total=${a2.meta.total} == ${b.disabled}，每行 status=0 且未离职`) : fail(`A2 total=${a2?.meta?.total} (期望 ${b.disabled})`);
  const a3 = await api("page=1&pageSize=500&employment=onboard&account=active");
  const a3ok = a3?.meta?.total === b.active && a3.data.every((u) => u.status === 1);
  a3ok ? ok(`A3 onboard+active total=${a3.meta.total} == ${b.active}`) : fail(`A3 total=${a3?.meta?.total} (期望 ${b.active})`);
  const a4 = await api("page=1&pageSize=20&employment=left&account=all");
  a4?.meta?.total === b.left ? ok(`A4 left total=${a4.meta.total} == ${b.left}`) : fail(`A4 total=${a4?.meta?.total} != ${b.left}`);

  // B 向后兼容
  const b1 = await api("page=1&pageSize=500&status=disabled");
  b1?.meta?.total === b.disabled ? ok(`B1 旧 status=disabled total=${b1.meta.total} == ${b.disabled}（兼容生效）`) : fail(`B1 total=${b1?.meta?.total} != ${b.disabled}`);

  // C 前端状态列
  if (b.stopped) {
    await page.goto(`${BASE}/settings?tab=users&q=${encodeURIComponent(b.stopped.username)}`);
    await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(1800);
    const row = page.locator("tr", { hasText: b.stopped.username }).first();
    const rowText = await row.innerText().catch(() => "");
    rowText.includes("停用") ? ok(`C1 停用样本 ${b.stopped.nickname} 行内含「停用」徽章`) : fail(`C1 未见「停用」，行文本=${rowText.replace(/\n/g, " | ")}`);
    await page.screenshot({ path: "scripts/_artifact_user_status_prod.png" });
    note("已截图 scripts/_artifact_user_status_prod.png");
  }

  await browser.close();
  console.log(`\n=== prod 结果: ${pass} 通过 / ${failed} 失败 ===`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error("ERR", e); process.exit(1); });
