import { adminPass } from "./lib/test-creds.mjs";
/**
 * 验证：离职「0 业务依赖用户」空接收人 FK 修复（users_successorUserId_fkey）
 *
 * 复现的崩溃载荷：连续办多个 0 依赖用户离职时，前端 mode 残留 "single"、singleTo=""，
 *   提交 {action:"offboard", mode:"single", toUserId:""} → 后端 successorUserId="" → FK 违反。
 *
 * 断言修复后：
 *   A. 直打崩溃载荷 {mode:"single", toUserId:""} → 退化 disable_only 成功，successorUserId IS NULL（无 FK）
 *   B. 正常 disable_only → 成功，successorUserId IS NULL
 *   C. per_type 空 perType → 退化成功，successorUserId IS NULL
 *   D. UI 真实复现：连续离职两个 0 依赖用户，第 2 个不再崩溃
 *
 * 跑法：DOTENV_CONFIG_PATH=.env.development.local npx tsx -r dotenv/config scripts/verify-offboard-empty-successor-dev.mjs
 */
import { chromium } from "playwright";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

let pass = 0, failed = 0;
const ok = (m) => { console.log(`✅ ${m}`); pass++; };
const fail = (m) => { console.log(`❌ ${m}`); failed++; };
const note = (m) => console.log(`ℹ ${m}`);

const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });

const TAG = "txfix";
const SALES_ROLE = "cmpxqpckz0003oq7qw8nkz4sa";
const CAMPUS = "cmpxr6yrb0002xrfd66fljsxb";

async function createUser(suffix) {
  const username = `${TAG}-${suffix}`;
  const hash = await bcrypt.hash("Test123456", 10);
  const u = await prisma.user.create({
    data: {
      username,
      nickname: `离职测试${suffix}`,
      passwordHash: hash,
      status: 1,
      userRoles: { create: { roleId: SALES_ROLE } },
      userCampuses: { create: { campusId: CAMPUS } },
    },
    select: { id: true, username: true, nickname: true },
  });
  return u;
}

async function cleanup() {
  const users = await prisma.user.findMany({ where: { username: { startsWith: `${TAG}-` } }, select: { id: true } });
  const ids = users.map((u) => u.id);
  if (ids.length === 0) return;
  // 先解除可能的 successor 自引用，再删关联与本体
  await prisma.user.updateMany({ where: { id: { in: ids } }, data: { successorUserId: null } });
  await prisma.userRole.deleteMany({ where: { userId: { in: ids } } });
  await prisma.userCampus.deleteMany({ where: { userId: { in: ids } } });
  await prisma.userTransfer.deleteMany({ where: { OR: [{ fromUserId: { in: ids } }, { operatorId: { in: ids } }] } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
}

async function main() {
  await cleanup(); // 清理上次残留
  note(`SALES_ROLE=${SALES_ROLE} CAMPUS=${CAMPUS}`);

  const ua = await createUser("a");
  const ub = await createUser("b");
  const uc = await createUser("c");
  const ud = await createUser("d");
  const ue = await createUser("e");
  note(`已建 5 个 0 依赖测试用户: ${[ua, ub, uc, ud, ue].map((u) => u.username).join(", ")}`);

  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

  const post = (id, body) =>
    page.evaluate(
      async ({ id, body }) => {
        const r = await fetch(`/api/users/${id}/transfer`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        return { status: r.status, json: await r.json().catch(() => null) };
      },
      { id, body },
    );

  // ===== A. 直打崩溃载荷：{mode:"single", toUserId:""} =====
  const ra = await post(ua.id, { action: "offboard", mode: "single", toUserId: "" });
  const da = await prisma.user.findUnique({ where: { id: ua.id }, select: { status: true, deletedAt: true, successorUserId: true } });
  if (ra.json?.success && da?.deletedAt && da.status === 0 && da.successorUserId === null) {
    ok(`A 崩溃载荷 {single,toUserId:""} 已退化成功：deletedAt 已设 + status=0 + successorUserId=NULL（无 FK）`);
  } else {
    fail(`A 失败 resp=${JSON.stringify(ra.json)} db=${JSON.stringify(da)}`);
  }

  // ===== B. 正常 disable_only =====
  const rb = await post(ub.id, { action: "offboard", mode: "disable_only" });
  const db = await prisma.user.findUnique({ where: { id: ub.id }, select: { status: true, deletedAt: true, successorUserId: true } });
  if (rb.json?.success && db?.deletedAt && db.status === 0 && db.successorUserId === null) {
    ok(`B disable_only 成功：successorUserId=NULL`);
  } else {
    fail(`B 失败 resp=${JSON.stringify(rb.json)} db=${JSON.stringify(db)}`);
  }

  // ===== C. per_type 空 perType =====
  const rc = await post(uc.id, { action: "offboard", mode: "per_type", perType: {} });
  const dc = await prisma.user.findUnique({ where: { id: uc.id }, select: { status: true, deletedAt: true, successorUserId: true } });
  if (rc.json?.success && dc?.deletedAt && dc.successorUserId === null) {
    ok(`C per_type 空 perType 已退化成功：successorUserId=NULL`);
  } else {
    fail(`C 失败 resp=${JSON.stringify(rc.json)} db=${JSON.stringify(dc)}`);
  }

  // ===== D. UI 真实复现：连续离职两个 0 依赖用户（ud → ue）=====
  async function offboardViaUI(u) {
    await page.goto(`${BASE}/settings`);
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    // 进入用户管理 tab（文案「用户管理」）
    await page.getByRole("tab", { name: /用户管理/ }).click().catch(() => {});
    await page.waitForTimeout(800);
    // 搜索框定位该用户（按 username）
    const search = page.locator('input[placeholder*="搜索"], input[type="search"]').first();
    if (await search.count()) { await search.fill(u.username); await page.waitForTimeout(800); }
    // 点该行「离职」按钮
    const row = page.locator("tr", { hasText: u.nickname }).first();
    await row.getByRole("button", { name: "离职" }).click({ timeout: 5000 });
    // Step1：等盘点完成 → 「下一步」
    await page.getByRole("button", { name: "下一步" }).click({ timeout: 8000 });
    // Step3：确认离职
    const confirm = page.getByRole("button", { name: /确认离职/ });
    await confirm.click({ timeout: 8000 });
    await page.waitForTimeout(1500);
  }

  let uiErr = null;
  try {
    await offboardViaUI(ud);
    await offboardViaUI(ue); // 第 2 个——修复前必崩
  } catch (e) {
    uiErr = e.message;
  }
  const dd = await prisma.user.findUnique({ where: { id: ud.id }, select: { deletedAt: true, successorUserId: true } });
  const de = await prisma.user.findUnique({ where: { id: ue.id }, select: { deletedAt: true, successorUserId: true } });
  if (dd?.deletedAt && dd.successorUserId === null && de?.deletedAt && de.successorUserId === null) {
    ok(`D UI 连续离职两个 0 依赖用户均成功：ud/ue deletedAt 已设 + successorUserId=NULL`);
  } else {
    fail(`D UI 连续离职失败 uiErr=${uiErr} ud=${JSON.stringify(dd)} ue=${JSON.stringify(de)}`);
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
