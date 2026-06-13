import { adminPass } from "./lib/test-creds.mjs";
/**
 * 回归（Codex stop-time review）：连续处理【有依赖】用户离职时，向导 mode 不能卡在无效的 disable_only。
 *
 * 修复前：重置 effect 设 mode="single"，纠正 effect 在 noDependency 变 false 时走空分支 →
 *   有依赖用户加载后 mode 残留 disable_only（无效），第 2 步无模式选中、无接收人选择器。
 * 修复后：纠正 effect 对 offboard 两分支都给有效 mode（无依赖 disable_only / 有依赖 single）。
 *
 * 断言：连续办两个【有依赖】用户离职，进第 2 步时「接收人（共 N 位候选）」选择器立即出现（mode=single），
 *   且有依赖单转 API 完整生效（successorUserId 设定 + 依赖 PromotionCode 改派接收人）。
 *
 * 跑法：DOTENV_CONFIG_PATH=.env.development.local npx tsx -r dotenv/config scripts/verify-offboard-consecutive-deps-dev.mjs
 */
import { chromium } from "playwright";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();
const CAMPUS = "cmpxr6yrb0002xrfd66fljsxb"; // 斗门井岸校区
const ROLE_SALES = "cmpxqpckz0003oq7qw8nkz4sa";
const ROLE_CAMPUS_ADMIN = "cmpxqpckx0002oq7q70s2qvc2";

let pass = 0, failed = 0;
const ok = (m) => { console.log(`✅ ${m}`); pass++; };
const fail = (m) => { console.log(`❌ ${m}`); failed++; };
const note = (m) => console.log(`ℹ ${m}`);

const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
const TAG = "txfixdep";

async function mkUser(suffix, roleId) {
  const hash = await bcrypt.hash("Test123456", 10);
  return prisma.user.create({
    data: {
      username: `${TAG}-${suffix}`,
      nickname: `连续依赖测试${suffix}`,
      passwordHash: hash,
      status: 1,
      campusId: CAMPUS,
      userRoles: { create: { roleId } },
      userCampuses: { create: { campusId: CAMPUS } },
    },
    select: { id: true, username: true, nickname: true },
  });
}

async function giveCodeDep(userId, tag) {
  // 给用户挂一个 PromotionCode（managerId）→ scanUserActiveDependencies.codes=1 → noDependency=false
  await prisma.promotionCode.create({
    data: { code: `${tag}`.slice(0, 20), batchId: `${TAG}-batch`, managerId: userId, campusId: CAMPUS },
  });
}

async function cleanup() {
  const users = await prisma.user.findMany({ where: { username: { startsWith: `${TAG}-` } }, select: { id: true } });
  const ids = users.map((u) => u.id);
  await prisma.promotionCode.deleteMany({ where: { batchId: `${TAG}-batch` } });
  if (!ids.length) return;
  await prisma.user.updateMany({ where: { id: { in: ids } }, data: { successorUserId: null } });
  await prisma.userTransfer.deleteMany({ where: { OR: [{ fromUserId: { in: ids } }, { operatorId: { in: ids } }] } });
  await prisma.userRole.deleteMany({ where: { userId: { in: ids } } });
  await prisma.userCampus.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
}

async function main() {
  await cleanup();
  const t1 = await mkUser("t1", ROLE_SALES);
  const t2 = await mkUser("t2", ROLE_SALES);
  const succ = await mkUser("succ", ROLE_CAMPUS_ADMIN); // codes 依赖要求接收人 campus_admin/super_admin
  await giveCodeDep(t1.id, `${TAG}c1`);
  await giveCodeDep(t2.id, `${TAG}c2`);
  note(`建好：目标(有依赖)=${t1.username}/${t2.username} 接收人(campus_admin)=${succ.username}`);

  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});

  // 进入第 2 步并断言 single 选择器出现（mode 未卡 disable_only）
  async function openToStep2AndCheck(u, label) {
    await page.goto(`${BASE}/settings`);
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    await page.getByRole("tab", { name: /用户管理/ }).click().catch(() => {});
    await page.waitForTimeout(600);
    const search = page.locator('input[placeholder*="搜索"], input[type="search"]').first();
    if (await search.count()) { await search.fill(u.username); await page.waitForTimeout(800); }
    const row = page.locator("tr", { hasText: u.nickname }).first();
    await row.getByRole("button", { name: "离职" }).click({ timeout: 5000 });
    await page.getByRole("button", { name: "下一步" }).click({ timeout: 8000 }); // step1 → step2
    // 关键断言：有依赖用户进第 2 步时，single 模式接收人选择器立即可见
    const pickerVisible = await page
      .getByText(/接收人（共/)
      .first()
      .isVisible()
      .catch(() => false);
    pickerVisible
      ? ok(`${label} 有依赖用户进第 2 步 mode=single（接收人选择器立即出现，未卡 disable_only）`)
      : fail(`${label} 第 2 步无接收人选择器 → mode 卡在 disable_only（Codex 缺陷复现）`);
    await page.keyboard.press("Escape").catch(() => {});
    await page.waitForTimeout(300);
  }

  await openToStep2AndCheck(t1, "F1");
  await openToStep2AndCheck(t2, "F2(连续第二个)");

  // F3：有依赖单转 API 完整生效（功能回归）
  const e3 = await page.evaluate(
    async ({ id, to }) => {
      const r = await fetch(`/api/users/${id}/transfer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "offboard", mode: "single", toUserId: to }),
      });
      return { status: r.status, json: await r.json().catch(() => null) };
    },
    { id: t1.id, to: succ.id },
  );
  const d1 = await prisma.user.findUnique({ where: { id: t1.id }, select: { deletedAt: true, successorUserId: true } });
  const codeAfter = await prisma.promotionCode.findFirst({ where: { code: `${TAG}c1`.slice(0, 20) }, select: { managerId: true } });
  if (e3.json?.success && d1?.deletedAt && d1.successorUserId === succ.id && codeAfter?.managerId === succ.id) {
    ok(`F3 有依赖单转成功：successorUserId=${succ.username} + PromotionCode.managerId 改派接收人`);
  } else {
    fail(`F3 失败 resp=${JSON.stringify(e3.json)} 目标=${JSON.stringify(d1)} code.managerId=${codeAfter?.managerId}（期望 ${succ.id}）`);
  }

  await browser.close();
  await cleanup();
  console.log(`\n=== ${pass} 通过 / ${failed} 失败 ===`);
  await prisma.$disconnect();
  process.exit(failed ? 1 : 0);
}

main().catch(async (e) => {
  console.error(e);
  await cleanup().catch(() => {});
  await prisma.$disconnect();
  process.exit(1);
});
