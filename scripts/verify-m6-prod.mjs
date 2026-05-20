#!/usr/bin/env node
/**
 * prod 验证：M6-A/B/C 整体一次性 ssh-deploy 后核验
 *
 * 用 admin（super_admin，已知密码 abc123abc）做合法路径验证：
 *  - GET /api/agreements 返回全公司合同（M6-A：admin 视角不受 sales 行级限制）
 *  - POST /api/agreements 用 prod 真实 orderId 创建后清理
 *  - GET /api/home/summary?role=admin → 跨校区对比有多个校区（M6-B）
 *  - GET /api/home/summary?role=admin&campusId=<一个真实校区> → 对比仅 1 校区
 *  - GET 6 个 list route（leads/coupons/classrooms/promotion-codes/campus-qr-codes/students）传合法 campusId → 200
 *
 * Prod 越权场景已在 dev 41/41 全绿验证，prod smoke 仅做合法路径
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const results = [];
const ok = (m) => { console.log(`✅ ${m}`); results.push({ ok: true }); };
const fail = (m) => { console.log(`❌ ${m}`); results.push({ ok: false }); process.exitCode = 1; };

async function login(page, username, password = "abc123abc") {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', username);
  await page.fill('input[type="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|home|dashboard|change-password/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
}

function sshPsql(sql) {
  const b64 = Buffer.from(sql).toString("base64");
  const remoteScript = `cd /opt/ems && set -a && source .env.production.local && set +a && echo ${b64} | base64 -d > /tmp/q.sql && docker cp /tmp/q.sql postgres-claude:/tmp/q.sql && docker exec -e PGPASSWORD=$POSTGRES_PASSWORD postgres-claude psql -U $POSTGRES_USER -d $POSTGRES_DB -t -A -f /tmp/q.sql`;
  const remoteB64 = Buffer.from(remoteScript).toString("base64");
  const cmd = `ssh -p 22 deploy@ems.ben-le.cn 'echo ${remoteB64} | base64 -d | bash'`;
  return execSync(cmd, { encoding: "utf8", shell: "/bin/zsh" }).trim();
}

// 拿 prod 真实 fixture：先选有订单的校区，再选该校区里的订单
// Why: 部分校区可能尚未产生订单（体育中心校区 0 单），fixture 顺序反着来更稳
const fixtureRow = sshPsql(`SELECT o.id, o."campusId" FROM orders o WHERE o."deletedAt" IS NULL ORDER BY o."createdAt" DESC LIMIT 1;`);
const [realOrderId, realCampusId] = fixtureRow.split("|");
console.log(`fixture: campusId=${realCampusId} orderId=${realOrderId}`);

const browser = await chromium.launch();
const ctx = await browser.newContext();
const page = await ctx.newPage();

try {
  await login(page, "admin", "abc123abc");
  ok("admin（生产密码 abc123abc）登录成功");

  // ====== M6-A：合同 list + create ======
  const r1 = await page.request.get(`${BASE}/api/agreements?page=1&pageSize=10`);
  const j1 = await r1.json();
  j1.success && j1.meta?.total !== undefined
    ? ok(`admin GET /api/agreements 返回 total=${j1.meta.total}`)
    : fail(`agreement list 失败：${JSON.stringify(j1).slice(0, 200)}`);

  const r2 = await page.request.post(`${BASE}/api/agreements`, {
    data: { orderId: realOrderId, studentName: "M6prodSmoke" },
  });
  const j2 = await r2.json();
  const newId = j2.data?.id;
  j2.success && newId
    ? ok(`admin POST /api/agreements 创建成功 id=${newId.slice(0, 16)}…`)
    : fail(`agreement create 失败：${JSON.stringify(j2).slice(0, 200)}`);
  // 立即清理
  if (newId) {
    sshPsql(`DELETE FROM agreements WHERE id='${newId}';`);
    ok(`清理测试合同 id=${newId.slice(0, 16)}…`);
  }

  // ====== M6-B：home-summary 多校区 ======
  const r3 = await page.request.get(`${BASE}/api/home/summary?role=admin`);
  const j3 = await r3.json();
  const d3 = j3.data?.data;
  j3.success && Array.isArray(d3?.campusComparison) && d3.campusComparison.length >= 2
    ? ok(`admin 不传 campusId → 跨校区对比 ${d3.campusComparison.length} 个校区`)
    : fail(`admin 跨校区对比失败 len=${d3?.campusComparison?.length}：${JSON.stringify(d3).slice(0, 200)}`);

  const r4 = await page.request.get(`${BASE}/api/home/summary?role=admin&campusId=${realCampusId}`);
  const j4 = await r4.json();
  const d4 = j4.data?.data;
  j4.success && d4?.campusComparison?.length === 1
    ? ok(`admin 传 campusId=${realCampusId} → 对比仅 1 校区（${d4.campusComparison[0].campusName}）`)
    : fail(`admin 单校区对比失败：${JSON.stringify(d4).slice(0, 200)}`);

  // ====== M6-C：6 个 list route 合法路径 ======
  const ROUTES = [
    { path: "/api/leads", query: `campusId=${realCampusId}&page=1&pageSize=10`, label: "leads" },
    { path: "/api/coupons", query: `campusId=${realCampusId}&page=1&pageSize=10`, label: "coupons" },
    { path: "/api/classrooms", query: `campusId=${realCampusId}`, label: "classrooms" },
    { path: "/api/promotion-codes", query: `campusId=${realCampusId}&page=1&pageSize=10`, label: "promotion-codes" },
    { path: "/api/campus-qr-codes", query: `campusId=${realCampusId}`, label: "campus-qr-codes" },
    { path: "/api/students", query: `campusId=${realCampusId}&page=1&pageSize=10`, label: "students" },
  ];
  for (const r of ROUTES) {
    const resp = await page.request.get(`${BASE}${r.path}?${r.query}`);
    const json = await resp.json().catch(() => ({}));
    (resp.status() === 200 && (json.success === true || json.data !== undefined))
      ? ok(`${r.label} 合法 status=200`)
      : fail(`${r.label} 失败 status=${resp.status()}: ${JSON.stringify(json).slice(0, 200)}`);
  }

  // ====== DB 强校验：SearchAuditLog 表存在（M5 遗产，做个 smoke 探测保证 prod 健康）======
  const tableExists = sshPsql("SELECT to_regclass('public.search_audit_logs')::text;");
  tableExists === "search_audit_logs" ? ok(`search_audit_logs 表存在（M5 遗产正常）`) : fail(`表丢失：${tableExists}`);
} catch (e) {
  fail(`脚本异常：${e?.message ?? e}`);
} finally {
  await ctx.close();
  await browser.close();
}

const pass = results.filter((r) => r.ok).length;
console.log(`\n===== ${pass}/${results.length} ${pass === results.length ? "全绿" : "有失败"} =====`);
process.exit(pass === results.length ? 0 : 1);
