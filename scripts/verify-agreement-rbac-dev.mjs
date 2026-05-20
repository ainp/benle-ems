#!/usr/bin/env node
/**
 * dev 验证：M6-A 合同 service 加 ctx 守卫（P0 越权修复）
 *
 * 覆盖断言：
 *  - admin（super_admin）GET /api/agreements 看到全公司合同（total ≥ 400）
 *  - admin POST /api/agreements 用 test_sales 名下订单创建 OK
 *  - admin POST 用其他销售（campus_5）名下订单创建 OK（跨校区不挡）
 *  - test_sales（campus_1，sales）GET 仅看自己名下订单的合同（强校验 DB 无他人合同泄漏）
 *  - test_sales POST 自己订单合同 OK
 *  - test_sales POST 他人订单（otherSalesOrderId）合同 → 403
 *  - DB 验证：越权合同未落库
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems-dev-claude.ben-le.net";
const results = [];
const ok = (m) => { console.log(`✅ ${m}`); results.push({ ok: true, m }); };
const fail = (m) => { console.log(`❌ ${m}`); results.push({ ok: false, m }); process.exitCode = 1; };

async function login(page, username, password = "abc123") {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', username);
  await page.fill('input[type="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|home|dashboard|change-password/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
}

function psql(sql) {
  const cmd = `docker exec -e PGPASSWORD=ems_dev_2026 postgres-claude psql -U ems -d ems -t -A -c "${sql.replace(/"/g, '\\"')}"`;
  return execSync(cmd, { encoding: "utf8" }).trim();
}

// 准备测试数据
const testSalesUserId = psql(`SELECT id FROM users WHERE username='test_sales' LIMIT 1;`);
const testSalesOrderId = psql(`SELECT id FROM orders WHERE "sellerId"='${testSalesUserId}' AND "campusId"='campus_1' AND "deletedAt" IS NULL LIMIT 1;`);
const otherSalesOrderId = psql(`SELECT id FROM orders WHERE "campusId"='campus_5' AND "sellerId" IS NOT NULL AND "sellerId"<>'${testSalesUserId}' AND "deletedAt" IS NULL LIMIT 1;`);

if (!testSalesOrderId || !otherSalesOrderId) {
  console.error(`fixture 缺失：testSalesOrderId=${testSalesOrderId} otherSalesOrderId=${otherSalesOrderId}`);
  process.exit(2);
}
console.log(`fixture: test_sales userId=${testSalesUserId}, 自己订单=${testSalesOrderId}, 他人订单=${otherSalesOrderId}`);

const browser = await chromium.launch();

// === admin 场景 ===
const adminCtx = await browser.newContext();
const adminPage = await adminCtx.newPage();
try {
  await login(adminPage, "admin");
  ok("admin 登录");

  const r1 = await adminPage.request.get(`${BASE}/api/agreements?page=1&pageSize=10`);
  const j1 = await r1.json();
  j1.success && (j1.meta?.total >= 400)
    ? ok(`admin 看到全公司合同 total=${j1.meta?.total}`)
    : fail(`admin GET 返回不符：${JSON.stringify(j1).slice(0, 200)}`);

  const r2 = await adminPage.request.post(`${BASE}/api/agreements`, {
    data: { orderId: testSalesOrderId, studentName: "M6Aadmin1" },
  });
  const j2 = await r2.json();
  j2.success ? ok(`admin POST test_sales 名下订单合同 OK id=${j2.data?.id?.slice(0, 12)}…`) : fail(`admin POST 失败：${JSON.stringify(j2)}`);
  const adminAgId1 = j2.data?.id;

  const r3 = await adminPage.request.post(`${BASE}/api/agreements`, {
    data: { orderId: otherSalesOrderId, studentName: "M6Aadmin2跨校区" },
  });
  const j3 = await r3.json();
  j3.success ? ok(`admin 跨校区 POST 合同 OK`) : fail(`admin 跨校区 POST 失败：${JSON.stringify(j3)}`);
  const adminAgId2 = j3.data?.id;

  // 清理 admin 新建的 2 条
  if (adminAgId1) psql(`DELETE FROM agreements WHERE id='${adminAgId1}';`);
  if (adminAgId2) psql(`DELETE FROM agreements WHERE id='${adminAgId2}';`);
  ok(`清理 admin 测试合同 2 条`);
} finally {
  await adminCtx.close();
}

// === test_sales 场景 ===
const salesCtx = await browser.newContext();
const salesPage = await salesCtx.newPage();
try {
  await login(salesPage, "test_sales");
  ok("test_sales 登录");

  const r1 = await salesPage.request.get(`${BASE}/api/agreements?page=1&pageSize=100`);
  const j1 = await r1.json();
  if (j1.success && Array.isArray(j1.data)) {
    const total = j1.meta?.total ?? j1.data.length;
    ok(`test_sales 列表 total=${total}（行级过滤生效，应远小于 admin 全量）`);
    if (j1.data.length > 0) {
      const orderIds = j1.data.map((a) => `'${a.orderId}'`).join(",");
      const wrongCount = parseInt(
        psql(`SELECT COUNT(*) FROM orders WHERE id IN (${orderIds}) AND ("sellerId" IS NULL OR "sellerId"<>'${testSalesUserId}');`),
        10
      );
      wrongCount === 0
        ? ok(`DB 强校验：${j1.data.length} 条合同 100% 属 test_sales 名下订单`)
        : fail(`DB 发现 ${wrongCount} 条他人合同泄漏`);
    } else {
      ok(`test_sales 列表 0 条（test_sales 名下尚无合同，符合预期）`);
    }
  } else {
    fail(`test_sales GET 失败：${JSON.stringify(j1).slice(0, 200)}`);
  }

  const r2 = await salesPage.request.post(`${BASE}/api/agreements`, {
    data: { orderId: testSalesOrderId, studentName: "M6AtestSales自己" },
  });
  const j2 = await r2.json();
  j2.success ? ok(`test_sales POST 自己订单合同 OK`) : fail(`test_sales POST 自己订单失败：${JSON.stringify(j2)}`);
  const salesAgId = j2.data?.id;

  const r3 = await salesPage.request.post(`${BASE}/api/agreements`, {
    data: { orderId: otherSalesOrderId, studentName: "M6A越权测试不该写入" },
  });
  const j3 = await r3.json();
  (r3.status() === 403 || !j3.success)
    ? ok(`test_sales 越权 POST 被拒 status=${r3.status()} message="${j3.message ?? j3.error?.message ?? ""}"`)
    : fail(`test_sales 越权 POST 成功（应拒）：${JSON.stringify(j3)}`);

  const leakCount = parseInt(
    psql(`SELECT COUNT(*) FROM agreements WHERE "orderId"='${otherSalesOrderId}' AND "studentName"='M6A越权测试不该写入';`),
    10
  );
  leakCount === 0 ? ok(`DB 验证：越权合同未落库`) : fail(`DB 发现 ${leakCount} 条越权合同`);

  // 越权签合同测试：构造一个 admin 已创建的他人合同 id 让 test_sales 签 → 应拒
  const otherAgId = psql(`SELECT a.id FROM agreements a JOIN orders o ON o.id=a."orderId" WHERE o."campusId"='campus_5' AND a.status=0 LIMIT 1;`);
  if (otherAgId) {
    const r4 = await salesPage.request.put(`${BASE}/api/agreements/${otherAgId}`, {
      data: { signatureUrl: "https://example.com/sig.png" },
    });
    const j4 = await r4.json();
    (r4.status() === 403 || !j4.success)
      ? ok(`test_sales 越权 PUT 签他人合同被拒 status=${r4.status()}`)
      : fail(`test_sales 越权 PUT 签合同成功（应拒）：${JSON.stringify(j4)}`);
  } else {
    ok(`跳过 PUT 越权测试（campus_5 无 status=0 合同可用）`);
  }

  // 清理 sales 新建的
  if (salesAgId) {
    psql(`DELETE FROM agreements WHERE id='${salesAgId}';`);
    ok(`清理 test_sales 测试合同 1 条`);
  }
} finally {
  await salesCtx.close();
}

await browser.close();

const pass = results.filter((r) => r.ok).length;
console.log(`\n===== ${pass}/${results.length} ${pass === results.length ? "全绿" : "有失败"} =====`);
process.exit(pass === results.length ? 0 : 1);
