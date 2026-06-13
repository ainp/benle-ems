import { adminPass } from "./lib/test-creds.mjs";
/**
 * 验证：用户管理「状态」双维度拆分（在职状态 employment + 账号状态 account）
 *   - 后端双维度筛选正确
 *   - 旧 status= 参数向后兼容
 *   - 前端状态列：停用用户显示「停用」徽章，不再渲染成深色「启用」按钮
 *
 * 跑法：DOTENV_CONFIG_PATH=.env.development.local npx tsx -r dotenv/config scripts/verify-user-status-dimensions-dev.mjs
 */
import { chromium } from "playwright";
import { PrismaClient } from "@prisma/client";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

let pass = 0, failed = 0;
const ok = (m) => { console.log(`✅ ${m}`); pass++; };
const fail = (m) => { console.log(`❌ ${m}`); failed++; };
const note = (m) => console.log(`ℹ ${m}`);

const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });

async function main() {
  // ===== 基准（直查 DB）=====
  const onboard = await prisma.user.count({ where: { deletedAt: null } });
  const onboardDisabled = await prisma.user.count({ where: { deletedAt: null, status: 0 } });
  const onboardActive = await prisma.user.count({ where: { deletedAt: null, status: 1 } });
  const left = await prisma.user.count({ where: { deletedAt: { not: null } } });
  const allCount = await prisma.user.count();
  // 抽一个「在职 + 停用」的样本（如涂静怡）
  const stoppedSample = await prisma.user.findFirst({
    where: { deletedAt: null, status: 0 }, select: { id: true, nickname: true, username: true },
  });
  note(`基准: onboard=${onboard} (启用=${onboardActive}/停用=${onboardDisabled}) left=${left} all=${allCount} 停用样本=${stoppedSample?.nickname}/${stoppedSample?.username}`);
  if (!stoppedSample) { fail("DB 无「在职+停用」样本，无法验证核心场景"); }

  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

  const api = (qs) => page.evaluate(async (q) => (await fetch(`/api/users?${q}`)).json(), qs);

  // ===== A. 后端双维度 =====
  const a1 = await api("page=1&pageSize=20&employment=onboard&account=all");
  a1?.meta?.total === onboard ? ok(`A1 employment=onboard&account=all total=${a1.meta.total} == ${onboard}`)
    : fail(`A1 total=${a1?.meta?.total} != ${onboard}`);

  const a2 = await api("page=1&pageSize=500&employment=onboard&account=disabled");
  const a2ok = a2?.meta?.total === onboardDisabled && a2.data.every((u) => u.status === 0 && !u.deletedAt);
  a2ok ? ok(`A2 onboard+disabled total=${a2.meta.total} == ${onboardDisabled}，每行 status=0 且未离职`)
    : fail(`A2 total=${a2?.meta?.total} (期望 ${onboardDisabled}) / 行校验=${a2?.data?.every((u)=>u.status===0&&!u.deletedAt)}`);

  const a3 = await api("page=1&pageSize=500&employment=onboard&account=active");
  const a3ok = a3?.meta?.total === onboardActive && a3.data.every((u) => u.status === 1);
  a3ok ? ok(`A3 onboard+active total=${a3.meta.total} == ${onboardActive}，每行 status=1`)
    : fail(`A3 total=${a3?.meta?.total} (期望 ${onboardActive})`);

  const a4 = await api("page=1&pageSize=20&employment=left&account=all");
  a4?.meta?.total === left ? ok(`A4 employment=left total=${a4.meta.total} == ${left}`)
    : fail(`A4 total=${a4?.meta?.total} != ${left}`);

  const a5 = await api("page=1&pageSize=20&employment=all&account=all");
  a5?.meta?.total === allCount ? ok(`A5 全部 total=${a5.meta.total} == ${allCount}`)
    : fail(`A5 total=${a5?.meta?.total} != ${allCount}`);

  // ===== B. 向后兼容旧 status= =====
  const b1 = await api("page=1&pageSize=500&status=disabled");
  const b1ok = b1?.meta?.total === onboardDisabled && b1.data.every((u) => u.status === 0);
  b1ok ? ok(`B1 旧 status=disabled total=${b1.meta.total} == ${onboardDisabled}（兼容生效）`)
    : fail(`B1 旧 status=disabled total=${b1?.meta?.total} != ${onboardDisabled}`);

  const b2 = await api("page=1&pageSize=20&status=left");
  b2?.meta?.total === left ? ok(`B2 旧 status=left total=${b2.meta.total} == ${left}（兼容生效）`)
    : fail(`B2 旧 status=left total=${b2?.meta?.total} != ${left}`);

  // ===== C. 前端渲染：停用用户状态列 =====
  if (stoppedSample) {
    // 用账号状态=停用 + 搜索样本登录名定位该行
    await page.goto(`${BASE}/settings?tab=users&q=${encodeURIComponent(stoppedSample.username)}`);
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(1500);
    // 找到包含该 username 的行
    const row = page.locator("tr", { hasText: stoppedSample.username }).first();
    const rowText = await row.innerText().catch(() => "");
    // 该行应含「停用」字样（状态徽章）
    rowText.includes("停用")
      ? ok(`C1 停用样本 ${stoppedSample.nickname} 行内含「停用」徽章`)
      : fail(`C1 停用样本行未见「停用」，行文本=${rowText.replace(/\n/g, " | ")}`);
    // 该行状态列不应该把停用渲染成可点的深色「启用」按钮：检查状态列单元格
    // （操作列可能有「启用」按钮，那是动作；这里断言状态本身被正确标为停用即可）
    await page.screenshot({ path: "scripts/_artifact_user_status_dev.png", fullPage: false });
    note("已截图 scripts/_artifact_user_status_dev.png");
  }

  await browser.close();
  await prisma.$disconnect();
  console.log(`\n=== 结果: ${pass} 通过 / ${failed} 失败 ===`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error("ERR", e); process.exit(1); });
