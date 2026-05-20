#!/usr/bin/env node
/**
 * dev 验证：M6-B home-summary 多校区聚合修复
 *
 * 用 test_finance_mc 持 campus_1+campus_3 两校区做对照：
 *  - 不传 campusId → 默认聚合两校区（旧逻辑只看 campus_1）
 *  - 传 campusId=campus_1 → 只看 campus_1
 *  - 传 campusId=campus_3 → 只看 campus_3
 *  - 聚合 ≈ campus_1 + campus_3 各自单值
 *  - 越权 campusId=campus_2 → 403
 *  - admin（super_admin）不传 → 跨校区对比全公司；传单值 → 仅 1 校区对比
 *
 * 接口响应嵌套：response.data.data.{kpis|todos|campusComparison}
 */
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems-dev-claude.ben-le.net";
const results = [];
const ok = (m) => { console.log(`✅ ${m}`); results.push({ ok: true }); };
const fail = (m) => { console.log(`❌ ${m}`); results.push({ ok: false }); process.exitCode = 1; };

async function login(page, username, password = "abc123") {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', username);
  await page.fill('input[type="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|home|dashboard|change-password/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
}

function parseInFlightCount(payload) {
  return parseInt(payload?.kpis?.find((k) => k.label === "在途资金")?.hint?.match(/(\d+) 笔/)?.[1] ?? "0", 10);
}
function parseRefundPending(payload) {
  return parseInt(payload?.todos?.find((t) => t.key === "refund-pending")?.count ?? "0", 10);
}
function parseVoucherPending(payload) {
  return parseInt(payload?.todos?.find((t) => t.key === "voucher-pending")?.count ?? "0", 10);
}

const browser = await chromium.launch();
const ctx = await browser.newContext();
const page = await ctx.newPage();

try {
  await login(page, "test_finance_mc");
  ok("test_finance_mc 登录（持 campus_1 + campus_3）");

  // === 场景 1：不传 campusId（修复后应聚合两校区） ===
  const r1 = await page.request.get(`${BASE}/api/home/summary?role=finance`);
  const j1 = await r1.json();
  j1.success ? ok(`不传 campusId 接口成功`) : fail(`不传 campusId 失败：${JSON.stringify(j1).slice(0, 300)}`);
  const d1 = j1.data?.data;
  const inFlightAll = parseInFlightCount(d1);
  const refundAll = parseRefundPending(d1);
  const voucherAll = parseVoucherPending(d1);
  ok(`聚合(不传)：voucher-pending=${voucherAll}, refund-pending=${refundAll}, in-flight 笔数=${inFlightAll}`);

  const r2 = await page.request.get(`${BASE}/api/home/summary?role=finance&campusId=campus_1`);
  const j2 = await r2.json();
  j2.success ? ok(`传 campusId=campus_1 成功`) : fail(`campus_1 失败：${JSON.stringify(j2).slice(0, 300)}`);
  const d2 = j2.data?.data;
  const inFlight1 = parseInFlightCount(d2);
  const refund1 = parseRefundPending(d2);
  const voucher1 = parseVoucherPending(d2);
  ok(`campus_1：voucher=${voucher1}, refund=${refund1}, in-flight=${inFlight1}`);

  const r3 = await page.request.get(`${BASE}/api/home/summary?role=finance&campusId=campus_3`);
  const j3 = await r3.json();
  j3.success ? ok(`传 campusId=campus_3 成功`) : fail(`campus_3 失败：${JSON.stringify(j3).slice(0, 300)}`);
  const d3 = j3.data?.data;
  const inFlight3 = parseInFlightCount(d3);
  const refund3 = parseRefundPending(d3);
  const voucher3 = parseVoucherPending(d3);
  ok(`campus_3：voucher=${voucher3}, refund=${refund3}, in-flight=${inFlight3}`);

  // 一致性
  inFlightAll === inFlight1 + inFlight3
    ? ok(`一致性 in-flight：聚合(${inFlightAll}) === campus_1(${inFlight1}) + campus_3(${inFlight3})`)
    : fail(`一致性失败 in-flight：聚合(${inFlightAll}) ≠ ${inFlight1}+${inFlight3}`);
  refundAll === refund1 + refund3
    ? ok(`一致性 refund-pending：聚合(${refundAll}) === ${refund1}+${refund3}`)
    : fail(`一致性失败 refund-pending：${refundAll} ≠ ${refund1}+${refund3}`);
  voucherAll === voucher1 + voucher3
    ? ok(`一致性 voucher-pending：聚合(${voucherAll}) === ${voucher1}+${voucher3}`)
    : fail(`一致性失败 voucher-pending：${voucherAll} ≠ ${voucher1}+${voucher3}`);

  // 关键回归：聚合 >= 单校区（修复前 fallback campusIds[0] 会等于 single）
  (inFlightAll >= inFlight1 && inFlightAll >= inFlight3)
    ? ok(`回归通过：in-flight 聚合(${inFlightAll}) >= 任一单校区 max(${inFlight1},${inFlight3})`)
    : fail(`回归失败：聚合比单校区还少`);

  // === 场景 2：越权 campusId=campus_2 → 403 ===
  const r4 = await page.request.get(`${BASE}/api/home/summary?role=finance&campusId=campus_2`);
  const j4 = await r4.json();
  (r4.status() === 403 || j4.error?.code === "FORBIDDEN")
    ? ok(`越权 campusId=campus_2 被拒 status=${r4.status()}`)
    : fail(`越权 campusId=campus_2 通过（应 403）：${JSON.stringify(j4).slice(0, 200)}`);

  // === 场景 3：admin（super_admin） ===
  await ctx.clearCookies();
  await login(page, "admin");
  ok("admin（super_admin）登录");

  const r5 = await page.request.get(`${BASE}/api/home/summary?role=admin`);
  const j5 = await r5.json();
  const d5 = j5.data?.data;
  j5.success && Array.isArray(d5?.campusComparison) && d5.campusComparison.length >= 3
    ? ok(`admin 不传 campusId → 跨校区对比 ${d5.campusComparison.length} 个校区`)
    : fail(`admin 跨校区对比失败 len=${d5?.campusComparison?.length}：${JSON.stringify(d5).slice(0, 200)}`);

  const r6 = await page.request.get(`${BASE}/api/home/summary?role=admin&campusId=campus_1`);
  const j6 = await r6.json();
  const d6 = j6.data?.data;
  j6.success && d6?.campusComparison?.length === 1
    ? ok(`admin 传 campusId=campus_1 → 对比仅 1 校区（${d6.campusComparison[0].campusName}）`)
    : fail(`admin 单校区对比 len=${d6?.campusComparison?.length}：${JSON.stringify(d6).slice(0, 200)}`);
} catch (e) {
  fail(`脚本异常：${e?.message ?? e}`);
} finally {
  await ctx.close();
  await browser.close();
}

const pass = results.filter((r) => r.ok).length;
console.log(`\n===== ${pass}/${results.length} ${pass === results.length ? "全绿" : "有失败"} =====`);
process.exit(pass === results.length ? 0 : 1);
