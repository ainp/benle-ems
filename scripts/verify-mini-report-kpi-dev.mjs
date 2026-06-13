#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// GET /api/wechat/mini/me/report-kpi dev 验证
// 用 jose 签 mini JWT，分 3 角色断言 kind + 关键 KPI 字段非空

import { SignJWT } from "jose";
import { chromium } from "playwright";
import { readFileSync } from "node:fs";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const envText = readFileSync(new URL("../.env.development.local", import.meta.url), "utf8");
const secretLine = envText.split("\n").find((l) => l.startsWith("AUTH_SECRET="));
if (!secretLine) { console.error("✗ 缺 AUTH_SECRET"); process.exit(1); }
const AUTH_SECRET = secretLine.split("=")[1].trim();
const SECRET_KEY = new TextEncoder().encode(AUTH_SECRET);

async function signMiniToken(payload) {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(SECRET_KEY);
}

async function callApi(token) {
  const r = await fetch(`${BASE}/api/wechat/mini/me/report-kpi`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await r.json();
  return { status: r.status, body };
}

const failures = [];
function assert(cond, msg) {
  if (cond) console.log(`  ✅ ${msg}`);
  else { console.log(`  ❌ ${msg}`); failures.push(msg); }
}

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext();
const page = await ctx.newPage();
await page.goto(`${BASE}/login`);
await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
await page.fill('input[type="password"]', ADMIN_PASS);
await page.click('button[type="submit"]');
await page.waitForURL(/\/$|dashboard/, { timeout: 20000 }).catch(() => {});

async function api(path) {
  return page.evaluate(async (p) => {
    const r = await fetch(p);
    return { status: r.status, body: await r.json() };
  }, path);
}

const session = await api("/api/auth/session");
const adminUserId = session.body?.user?.id;
const usersRes = await api("/api/users?pageSize=200");
const users = usersRes.body?.data ?? [];
const teacherUser = users.find((u) => u.username === "test_teacher");
const salesUser = users.find((u) => u.username === "test_sales");
console.log(`admin=${adminUserId} teacher=${teacherUser?.id} sales=${salesUser?.id}`);

// 用例 1: super_admin → kind=finance
console.log("\n=== 用例 1: super_admin (finance kind) ===");
const adminToken = await signMiniToken({ userId: adminUserId, userType: "staff", roles: ["super_admin"], campusIds: [] });
const r1 = await callApi(adminToken);
console.log(`  HTTP ${r1.status} kind=${r1.body?.data?.kind}`);
assert(r1.status === 200, "admin: 200");
assert(r1.body?.data?.kind === "finance", "admin: kind=finance");
assert(typeof r1.body?.data?.kpi?.reconciledRevenue === "number", "admin: kpi.reconciledRevenue 是数字");

// 用例 2: teacher → kind=teacher
if (teacherUser) {
  console.log("\n=== 用例 2: test_teacher (teacher kind) ===");
  const teacherToken = await signMiniToken({
    userId: teacherUser.id, userType: "staff", roles: ["teacher"],
    campusIds: teacherUser.campusId ? [teacherUser.campusId] : [],
  });
  const r2 = await callApi(teacherToken);
  console.log(`  HTTP ${r2.status} kind=${r2.body?.data?.kind}`);
  assert(r2.status === 200, "teacher: 200");
  assert(r2.body?.data?.kind === "teacher", "teacher: kind=teacher");
  assert(typeof r2.body?.data?.kpi?.todaySchedulesTotal === "number", "teacher: kpi.todaySchedulesTotal 数字");
  assert(typeof r2.body?.data?.kpi?.pendingHomeworkCount === "number", "teacher: kpi.pendingHomeworkCount 数字");
}

// 用例 3: sales → kind=sales（跨绑定校区累加）
if (salesUser) {
  console.log("\n=== 用例 3: test_sales (sales kind) ===");
  const salesToken = await signMiniToken({
    userId: salesUser.id, userType: "staff", roles: ["sales"],
    campusIds: salesUser.campusId ? [salesUser.campusId] : [],
  });
  const r3 = await callApi(salesToken);
  console.log(`  HTTP ${r3.status} kind=${r3.body?.data?.kind}`);
  assert(r3.status === 200, "sales: 200");
  assert(r3.body?.data?.kind === "sales", "sales: kind=sales");
  assert(typeof r3.body?.data?.kpi?.unfollowedTotal === "number", "sales: kpi.unfollowedTotal 数字");
  assert(typeof r3.body?.data?.kpi?.monthRevenue?.newAmount === "number", "sales: monthRevenue.newAmount 数字");
}

// 用例 4: parent → kind=null
console.log("\n=== 用例 4: parent (kind=null) ===");
const parentToken = await signMiniToken({ userId: "fake-member-id", userType: "parent", roles: [], campusIds: [] });
const r4 = await callApi(parentToken);
console.log(`  HTTP ${r4.status} kind=${r4.body?.data?.kind}`);
assert(r4.status === 200, "parent: 200");
assert(r4.body?.data?.kind === null, "parent: kind=null");

await browser.close();
if (failures.length > 0) { console.log(`\n失败 ${failures.length} 项`); process.exit(1); }
else console.log("\n全部通过");
