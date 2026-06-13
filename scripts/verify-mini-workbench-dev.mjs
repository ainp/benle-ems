import { adminPass } from "./lib/test-creds.mjs";
/**
 * dev 端验证：GET /api/wechat/mini/me/workbench 对不同角色返回正确 tabLabel/workbench/badge
 *
 * 思路：直接用 jose 签 mini JWT（绕过 wx code 流程），用 admin web 登录从 DB 拿
 * 真实测试账号的 userId / roles / campusIds，然后注入到 mini JWT 中调接口断言。
 *
 * 覆盖断言：
 *   1) admin（super_admin，被指定为 DiscountPolicy 审批人）→ workbench=approver / tabLabel=审批
 *   2) test_teacher（teacher）→ workbench=teacher / tabLabel=作业
 *   3) test_sales（sales）→ workbench=sales / tabLabel=销售
 *   4) parent（userType=parent）→ workbench=parent / tabLabel=作业 / studentList 有学生
 */

import { SignJWT } from "jose";
import { chromium } from "playwright";
import { readFileSync } from "node:fs";

const BASE = "https://ems-dev-claude.ben-le.net";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();

// 从 .env.development.local 读 AUTH_SECRET（不打印值）
const envText = readFileSync(new URL("../.env.development.local", import.meta.url), "utf8");
const secretLine = envText.split("\n").find((l) => l.startsWith("AUTH_SECRET="));
if (!secretLine) {
  console.error("✗ .env.development.local 缺少 AUTH_SECRET");
  process.exit(1);
}
const AUTH_SECRET = secretLine.split("=")[1].trim();
const SECRET_KEY = new TextEncoder().encode(AUTH_SECRET);

async function signMiniToken(payload) {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(SECRET_KEY);
}

async function callWorkbench(token) {
  const r = await fetch(`${BASE}/api/wechat/mini/me/workbench`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await r.json();
  return { status: r.status, body };
}

const failures = [];
function assert(cond, msg) {
  if (cond) console.log(`  ✅ ${msg}`);
  else {
    console.log(`  ❌ ${msg}`);
    failures.push(msg);
  }
}

(async () => {
  console.log("=== 启动 Playwright 拿 admin session ===");
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"]', ADMIN_USER);
  await page.fill('input[name="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 20000 }).catch(() => {});
  console.log("  ✅ admin 已登录");

  async function api(path, init) {
    return page.evaluate(async ([p, i]) => {
      const r = await fetch(p, {
        ...(i ?? {}),
        headers: { "Content-Type": "application/json", ...((i?.headers) ?? {}) },
      });
      try { return { status: r.status, body: await r.json() }; }
      catch { return { status: r.status, body: null }; }
    }, [path, init]);
  }

  // 拿当前 admin 用户 + 测试账号信息
  const session = await api("/api/auth/session");
  const adminUserId = session.body?.user?.id;
  console.log(`  admin userId=${adminUserId}`);

  const usersRes = await api("/api/users?pageSize=200");
  const users = usersRes.body?.data ?? [];
  const teacherUser = users.find((u) => u.username === "test_teacher");
  const salesUser = users.find((u) => u.username === "test_sales");
  if (!teacherUser || !salesUser) {
    console.error("  ✗ 缺 test_teacher / test_sales，请先 seed RBAC 测试账号");
    process.exit(1);
  }
  console.log(`  test_teacher userId=${teacherUser.id} / test_sales userId=${salesUser.id}`);

  // 找一个 parent（MemberUser）+ 关联学生
  const memRes = await api("/api/students?pageSize=20");
  const studentWithParent = (memRes.body?.data ?? []).find((s) => s.memberUserId);
  console.log(`  样本学生: ${studentWithParent?.name} / memberUserId=${studentWithParent?.memberUserId}`);

  // 给 admin 建一个被指定为审批人的 DiscountPolicy（验证 approver 分支）
  const TAG = `wb_${Date.now().toString(36)}`;
  const policyRes = await api("/api/discount-policies", {
    method: "POST",
    body: JSON.stringify({
      name: `工作台验证-${TAG}`,
      type: 1, value: 100, scope: 0, applyTo: "tuition",
      needApproval: true, approverType: 2, approverUserId: adminUserId,
      status: 1, sort: 0,
    }),
  });
  const policyId = policyRes.body?.data?.id;
  console.log(`  指定 admin 为审批人的 policy id=${policyId}`);

  // ========== 用例 1: admin = approver（被指定为 policy 审批人） ==========
  console.log("\n=== 用例 1: admin (approver) ===");
  const adminToken = await signMiniToken({
    userId: adminUserId,
    userType: "staff",
    roles: ["super_admin"],
    campusIds: [],
  });
  const r1 = await callWorkbench(adminToken);
  console.log(`  HTTP ${r1.status}`);
  console.log(`  body: ${JSON.stringify(r1.body)}`);
  assert(r1.status === 200, "admin: 接口 200");
  assert(r1.body?.data?.workbench === "approver", "admin: workbench=approver");
  assert(r1.body?.data?.tabLabel === "审批", "admin: tabLabel=审批");

  // ========== 用例 2: test_teacher = teacher ==========
  console.log("\n=== 用例 2: test_teacher (teacher) ===");
  const teacherToken = await signMiniToken({
    userId: teacherUser.id,
    userType: "staff",
    roles: ["teacher"],
    campusIds: teacherUser.campusId ? [teacherUser.campusId] : [],
  });
  const r2 = await callWorkbench(teacherToken);
  console.log(`  body: ${JSON.stringify(r2.body)}`);
  assert(r2.status === 200, "teacher: 接口 200");
  assert(r2.body?.data?.workbench === "teacher", "teacher: workbench=teacher");
  assert(r2.body?.data?.tabLabel === "作业", "teacher: tabLabel=作业");

  // ========== 用例 3: test_sales = sales ==========
  console.log("\n=== 用例 3: test_sales (sales) ===");
  const salesToken = await signMiniToken({
    userId: salesUser.id,
    userType: "staff",
    roles: ["sales"],
    campusIds: salesUser.campusId ? [salesUser.campusId] : [],
  });
  const r3 = await callWorkbench(salesToken);
  console.log(`  body: ${JSON.stringify(r3.body)}`);
  assert(r3.status === 200, "sales: 接口 200");
  assert(r3.body?.data?.workbench === "sales", "sales: workbench=sales");
  assert(r3.body?.data?.tabLabel === "销售", "sales: tabLabel=销售");

  // ========== 用例 4: parent ==========
  if (studentWithParent?.memberUserId) {
    console.log("\n=== 用例 4: parent ===");
    const parentToken = await signMiniToken({
      userId: studentWithParent.memberUserId,
      userType: "parent",
      roles: ["parent"],
      campusIds: [],
      studentIds: [studentWithParent.id],
    });
    const r4 = await callWorkbench(parentToken);
    console.log(`  body: ${JSON.stringify(r4.body)}`);
    assert(r4.status === 200, "parent: 接口 200");
    assert(r4.body?.data?.workbench === "parent", "parent: workbench=parent");
    assert(r4.body?.data?.tabLabel === "作业", "parent: tabLabel=作业");
    assert(Array.isArray(r4.body?.data?.studentList) && r4.body.data.studentList.length >= 1, "parent: studentList 含学生");
  } else {
    console.log("\n=== 用例 4 跳过（无含 memberUserId 的学生） ===");
  }

  // 清理：删除测试 policy（status=0 兼容软删）
  if (policyId) {
    await api(`/api/discount-policies/${policyId}`, { method: "DELETE" }).catch(() => {});
    console.log(`\n  清理 policy ${policyId}`);
  }

  await browser.close();

  console.log("\n=== 验证总结 ===");
  if (failures.length === 0) {
    console.log("✅ 全部断言通过");
    process.exit(0);
  } else {
    console.log(`❌ ${failures.length} 个断言失败:`);
    failures.forEach((f) => console.log(`  - ${f}`));
    process.exit(1);
  }
})();
