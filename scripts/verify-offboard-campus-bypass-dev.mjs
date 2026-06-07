/**
 * 安全回归（Codex stop-time review）：接收人 ID 归一化必须在 campus_admin 校区边界校验【之前】。
 *
 * 漏洞（修复前）：路由用未 trim 的带空格 ID 做校区校验 → findMany 查不到 → 校验空跑放行，
 *   而 executeTransfer 再 trim 出真实用户 → campus_admin 把业务转给管辖外校区的接收人（越权）。
 *
 * 用例：campus_admin（管辖校区 A）对本校区 0 依赖用户办离职：
 *   E1 接收人在校区 B（管辖外）+ ID 带前后空格 → 必须 403（边界不被空格绕过），目标用户不被停用。
 *   E2 接收人在校区 A（管辖内）+ ID 带前后空格 → 不被 403，离职成功且 successorUserId=接收人（证明 trim 后真实生效）。
 *
 * 跑法：DOTENV_CONFIG_PATH=.env.development.local npx tsx -r dotenv/config scripts/verify-offboard-campus-bypass-dev.mjs
 */
import { chromium } from "playwright";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const BASE = process.env.BASE ?? "http://localhost:20300";
const CAMPUS_A = "cmq06uk0s0002xrcue394jr16"; // 东莞校区
const CAMPUS_B = "cmpz86drd0002xr50y6zaafwk"; // 中珠校区
const ROLE_CAMPUS_ADMIN = "cmpxqpckx0002oq7q70s2qvc2";
const ROLE_SALES = "cmpxqpckz0003oq7qw8nkz4sa";

let pass = 0, failed = 0;
const ok = (m) => { console.log(`✅ ${m}`); pass++; };
const fail = (m) => { console.log(`❌ ${m}`); failed++; };
const note = (m) => console.log(`ℹ ${m}`);

const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
const TAG = "txfixca";

async function mkUser(suffix, roleId, campusId) {
  const hash = await bcrypt.hash("Test123456", 10);
  return prisma.user.create({
    data: {
      username: `${TAG}-${suffix}`,
      nickname: `越权测试${suffix}`,
      passwordHash: hash,
      status: 1,
      campusId,
      userRoles: { create: { roleId } },
      userCampuses: { create: { campusId } },
    },
    select: { id: true, username: true, nickname: true },
  });
}

async function cleanup() {
  const users = await prisma.user.findMany({ where: { username: { startsWith: `${TAG}-` } }, select: { id: true } });
  const ids = users.map((u) => u.id);
  if (!ids.length) return;
  await prisma.user.updateMany({ where: { id: { in: ids } }, data: { successorUserId: null } });
  await prisma.userTransfer.deleteMany({ where: { OR: [{ fromUserId: { in: ids } }, { operatorId: { in: ids } }] } });
  await prisma.userRole.deleteMany({ where: { userId: { in: ids } } });
  await prisma.userCampus.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
}

async function main() {
  await cleanup();
  const ca = await mkUser("ca", ROLE_CAMPUS_ADMIN, CAMPUS_A);      // 校区管理员（管辖 A）
  const tgt1 = await mkUser("t1", ROLE_SALES, CAMPUS_A);          // 离职目标（校区 A，0 依赖）
  const tgt2 = await mkUser("t2", ROLE_SALES, CAMPUS_A);          // 离职目标 2（校区 A，0 依赖）
  const sb = await mkUser("sb", ROLE_SALES, CAMPUS_B);            // 接收人（校区 B，管辖外）
  const sa = await mkUser("sa", ROLE_SALES, CAMPUS_A);            // 接收人（校区 A，管辖内）
  note(`建好：ca=${ca.username} 目标=${tgt1.username}/${tgt2.username} 接收人B=${sb.username} 接收人A=${sa.username}`);

  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ca.username);
  await page.fill('input[type="password"]', "Test123456");
  await page.click('button[type="submit"]');
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});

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

  // ===== E1：跨校区接收人 + 空格 ID → 必须 403，目标不被停用 =====
  const e1 = await post(tgt1.id, { action: "offboard", mode: "single", toUserId: `  ${sb.id}  ` });
  const d1 = await prisma.user.findUnique({ where: { id: tgt1.id }, select: { deletedAt: true, successorUserId: true } });
  if (e1.status === 403 && d1?.deletedAt === null && d1.successorUserId === null) {
    ok(`E1 跨校区接收人(带空格) 被拒 403：${e1.json?.error?.message ?? ""}；目标未停用、未写 successor`);
  } else {
    fail(`E1 越权未拦截！status=${e1.status} resp=${JSON.stringify(e1.json)} 目标=${JSON.stringify(d1)}`);
  }

  // ===== E2：管辖内接收人 + 空格 ID → 不被 403，离职成功且 successorUserId=接收人 =====
  const e2 = await post(tgt2.id, { action: "offboard", mode: "single", toUserId: `  ${sa.id}  ` });
  const d2 = await prisma.user.findUnique({ where: { id: tgt2.id }, select: { deletedAt: true, successorUserId: true } });
  if (e2.status !== 403 && e2.json?.success && d2?.deletedAt && d2.successorUserId === sa.id) {
    ok(`E2 管辖内接收人(带空格) 放行：trim 后真实生效，successorUserId=${sa.username}`);
  } else {
    fail(`E2 失败 status=${e2.status} resp=${JSON.stringify(e2.json)} 目标=${JSON.stringify(d2)}（期望 successor=${sa.id}）`);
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
