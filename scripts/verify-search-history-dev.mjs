#!/usr/bin/env node
/**
 * dev 验证：M5 搜索历史 (localStorage) + SearchAuditLog 落库
 *
 * 覆盖断言：
 *  1. 登录后清空 localStorage，唤起命令面板 → 空查询时显示占位提示（无历史）
 *  2. 输入 "admin" → 防抖后命中 → localStorage 写入 ems_search_history_v1
 *  3. 关闭命令面板，再次唤起 → 空查询时显示「最近搜索」分组（heading 含 "最近搜索"）
 *  4. 点击历史项 → query 被回填为该词 + 触发新一次搜索
 *  5. × 删除单条历史 → localStorage 中该词消失
 *  6. 清空按钮 → localStorage 清零
 *  7. 多次输入累积 → localStorage 至多 5 条（HISTORY_MAX）+ 去重
 *  8. SearchAuditLog 表写入断言：本次会话产生的记录含 userId/role/q/hitCount/queryDurationMs/ip/userAgent
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems-dev-claude.ben-le.net";
const HISTORY_KEY = "ems_search_history_v1";
const results = [];
const ok = (m) => { console.log(`✅ ${m}`); results.push({ ok: true, m }); };
const fail = (m) => { console.log(`❌ ${m}`); results.push({ ok: false, m }); process.exitCode = 1; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function login(page) {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', "admin");
  await page.fill('input[type="password"]', "abc123");
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|home|dashboard|change-password/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
}

async function openPalette(page) {
  await page.keyboard.press("Meta+k");
  await wait(300);
  const dialog = page.locator('[role="dialog"]');
  let visible = await dialog.first().isVisible().catch(() => false);
  if (!visible) {
    await page.keyboard.press("Control+k");
    await wait(300);
    visible = await dialog.first().isVisible().catch(() => false);
  }
  return visible;
}

async function closePalette(page) {
  await page.keyboard.press("Escape");
  await wait(500);
}

async function readLocalHistory(page) {
  return await page.evaluate((key) => {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : [];
  }, HISTORY_KEY);
}

function psql(sql) {
  const cmd = `docker exec -e PGPASSWORD=ems_dev_2026 postgres-claude psql -U ems -d ems -t -A -c "${sql.replace(/"/g, '\\"')}"`;
  return execSync(cmd, { encoding: "utf8" }).trim();
}

const browser = await chromium.launch();
const ctx = await browser.newContext();
const page = await ctx.newPage();

try {
  await login(page);
  ok("admin 登录成功");

  // 记录测试前 SearchAuditLog 表中现有记录数（用于隔离本次新增）
  const baselineCount = parseInt(psql("SELECT COUNT(*) FROM search_audit_logs;"), 10);
  ok(`baseline SearchAuditLog 行数 = ${baselineCount}`);

  // Step 1: 清空 localStorage，唤起面板 → 空查询时显示占位（无历史）
  await page.evaluate((key) => window.localStorage.removeItem(key), HISTORY_KEY);
  let opened = await openPalette(page);
  opened ? ok("Cmd+K 唤起命令面板") : fail("无法唤起命令面板");

  const placeholderVisible = await page.locator('text=/支持搜索 10 类实体/').first().isVisible().catch(() => false);
  placeholderVisible ? ok("无历史时显示占位提示") : fail("无历史时占位提示缺失");

  const historyHeadingHidden = await page.locator('text=/最近搜索/').first().isVisible().catch(() => false);
  !historyHeadingHidden ? ok("无历史时不显示「最近搜索」heading") : fail("无历史却显示了历史 heading");

  // Step 2: 输入 "admin" 触发搜索（用预期命中词避免 empty）
  await page.locator('[cmdk-input]').first().fill("admin");
  await wait(1500);
  const apiHits = await page.locator('text=/共\\s\\d+\\s条/').first().textContent().catch(() => null);
  apiHits ? ok(`输入 "admin" 触发服务端搜索：${apiHits}`) : fail("未触发服务端搜索");

  // 等待 history 写入
  await wait(300);
  let local = await readLocalHistory(page);
  (local.length === 1 && local[0].q === "admin") ? ok(`localStorage 已写入历史：${JSON.stringify(local[0])}`) : fail(`historyEntry 错误：${JSON.stringify(local)}`);
  (typeof local[0]?.ts === "number" && typeof local[0]?.hitCount === "number") ? ok(`HistoryEntry 字段类型正确（ts/hitCount）`) : fail(`HistoryEntry 字段类型不符：${JSON.stringify(local[0])}`);

  // Step 3: 关闭后再开，空查询时显示「最近搜索」分组
  await closePalette(page);
  opened = await openPalette(page);
  opened ? ok("重开命令面板") : fail("无法重开命令面板");

  const historyHeadingShown = await page.locator('text=/最近搜索/').first().isVisible().catch(() => false);
  historyHeadingShown ? ok("空查询时显示「最近搜索」heading") : fail("「最近搜索」heading 未渲染");

  const historyItemCount = await page.locator('[data-testid="search-history-item"]').count();
  historyItemCount === 1 ? ok(`显示 1 条历史项`) : fail(`历史项数量错误：${historyItemCount}`);

  // Step 4: 点击历史项 → query 回填 + 触发搜索
  await page.locator('[data-testid="search-history-item"]').first().click();
  await wait(1500);
  const refilledValue = await page.locator('[cmdk-input]').first().inputValue().catch(() => "");
  refilledValue === "admin" ? ok(`点击历史项回填 query=admin`) : fail(`回填错误：${refilledValue}`);
  const apiHitsAfterRefill = await page.locator('text=/共\\s\\d+\\s条/').first().textContent().catch(() => null);
  apiHitsAfterRefill ? ok(`回填后再次触发搜索：${apiHitsAfterRefill}`) : fail("回填后未再次搜索");

  // 累积多个查询测 5 条上限 + 去重
  await page.locator('[cmdk-input]').first().fill("");
  await wait(300);
  for (const q of ["测试", "学生", "订单", "班级", "合同", "退款"]) {
    await page.locator('[cmdk-input]').first().fill(q);
    await wait(1100);
  }
  local = await readLocalHistory(page);
  local.length === 5 ? ok(`localStorage 至多 5 条（HISTORY_MAX 生效）`) : fail(`长度错误：${local.length}`);
  const uniqueQs = new Set(local.map((e) => e.q));
  uniqueQs.size === local.length ? ok(`localStorage 去重通过`) : fail(`存在重复 q：${[...local.map((e) => e.q)]}`);
  // 最新输入 "退款" 应该排在最前面
  local[0]?.q === "退款" ? ok(`最新查询 "${local[0]?.q}" 排在第一位`) : fail(`时序错误：第一位是 ${local[0]?.q}`);

  // Step 5: × 删除单条历史
  await closePalette(page);
  await openPalette(page);
  // 删第一条
  const firstRemoveBtn = page.locator('[data-testid="search-history-remove"]').first();
  await firstRemoveBtn.click({ force: true });
  await wait(300);
  local = await readLocalHistory(page);
  local.length === 4 ? ok(`删除单条后剩 4 条`) : fail(`删除后长度错误：${local.length}`);
  local.find((e) => e.q === "退款") ? fail(`"退款" 应该被删除但仍在`) : ok(`"退款" 已从历史中移除`);

  // Step 6: 清空全部
  await page.locator('[data-testid="search-history-clear"]').click();
  await wait(300);
  local = await readLocalHistory(page);
  local.length === 0 ? ok(`「清空」按钮清零 localStorage`) : fail(`清空后仍有 ${local.length} 条`);

  // 清空后立即应该看到占位（不再显示 history heading）
  const historyAfterClear = await page.locator('text=/最近搜索/').first().isVisible().catch(() => false);
  !historyAfterClear ? ok(`清空后「最近搜索」heading 消失`) : fail(`清空后 heading 仍在`);

  await closePalette(page);

  // Step 7: DB 验证 SearchAuditLog 落库
  // 等待 fire-and-forget 写入完成
  await wait(2000);
  const newCount = parseInt(psql("SELECT COUNT(*) FROM search_audit_logs;"), 10);
  const delta = newCount - baselineCount;
  delta > 0 ? ok(`SearchAuditLog 新增 ${delta} 行（baseline=${baselineCount} → now=${newCount}）`) : fail(`SearchAuditLog 无新增`);

  // 检查最近一条的字段完整性
  const latest = psql(`SELECT "userId", "role", "q", "hitCount", "queryDurationMs", COALESCE("ip", '<null>'), COALESCE("userAgent", '<null>') FROM search_audit_logs ORDER BY id DESC LIMIT 1;`);
  const [userId, role, q, hitCount, durMs, ip, ua] = latest.split("|");
  userId && userId.length > 0 ? ok(`审计日志 userId="${userId}"`) : fail(`userId 缺失：${userId}`);
  role && role.length > 0 ? ok(`审计日志 role="${role}"`) : fail(`role 缺失：${role}`);
  q && q.length > 0 ? ok(`审计日志 q="${q}"`) : fail(`q 缺失：${q}`);
  /^\d+$/.test(hitCount) ? ok(`审计日志 hitCount=${hitCount}（数字类型）`) : fail(`hitCount 非数字：${hitCount}`);
  /^\d+$/.test(durMs) && parseInt(durMs, 10) >= 0 ? ok(`审计日志 queryDurationMs=${durMs}（≥0）`) : fail(`queryDurationMs 异常：${durMs}`);
  ip !== undefined ? ok(`审计日志 ip 列已写（值="${ip}"）`) : fail(`ip 列缺失`);
  ua !== undefined ? ok(`审计日志 userAgent 列已写（前 30 字符="${ua?.slice(0, 30)}"…）`) : fail(`userAgent 列缺失`);

  // 检查 3 个索引是否存在
  const idxList = psql(`SELECT indexname FROM pg_indexes WHERE tablename = 'search_audit_logs' ORDER BY indexname;`);
  ["search_audit_logs_createdAt_idx", "search_audit_logs_userId_createdAt_idx", "search_audit_logs_hitCount_idx"].forEach((name) => {
    idxList.includes(name) ? ok(`索引 ${name} 已建`) : fail(`索引 ${name} 缺失`);
  });

} catch (e) {
  console.error(`脚本异常退出：${e?.message ?? e}`);
  fail(`脚本异常：${e?.message ?? e}`);
} finally {
  await ctx.close();
  await browser.close();
}

const pass = results.filter((r) => r.ok).length;
const total = results.length;
console.log(`\n===== ${pass}/${total} ${pass === total ? "全绿" : "有失败"} =====`);
process.exit(pass === total ? 0 : 1);
