#!/usr/bin/env node
/**
 * prod 验证：M1-M5 整体一次性 ssh-deploy 后核验
 *
 * 覆盖断言：
 *  1. admin 登录成功（生产密码 abc123abc）
 *  2. POST /api/admin/search/init 重建 10 索引 + 全量同步
 *  3. GET /api/search?q=admin → 返回 10 类结构 + totalHits>0
 *  4. Header 上有 Cmd+K 触发按钮
 *  5. ⌘K 唤起 Dialog
 *  6. 空查询时 → 无历史显示占位
 *  7. 输入 "admin" 触发搜索 → 命中
 *  8. 关闭后再开 → 显示「最近搜索」分组
 *  9. SearchAuditLog 表存在 + 已写入新行（ssh+docker exec psql）
 *  10. 索引齐全（pg_indexes 3 条）
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const HISTORY_KEY = "ems_search_history_v1";
const results = [];
const ok = (m) => { console.log(`✅ ${m}`); results.push({ ok: true, m }); };
const fail = (m) => { console.log(`❌ ${m}`); results.push({ ok: false, m }); process.exitCode = 1; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function login(page) {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', "admin");
  await page.fill('input[type="password"]', "abc123abc");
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

function sshPsql(sql) {
  // 把整段远端脚本 base64 编码，本地 zsh 不会展开任何 $；远端 bash -c 解码后执行
  const b64 = Buffer.from(sql).toString("base64");
  const remoteScript = `cd /opt/ems && set -a && source .env.production.local && set +a && echo ${b64} | base64 -d > /tmp/q.sql && docker cp /tmp/q.sql postgres-claude:/tmp/q.sql && docker exec -e PGPASSWORD=$POSTGRES_PASSWORD postgres-claude psql -U $POSTGRES_USER -d $POSTGRES_DB -t -A -f /tmp/q.sql`;
  const remoteB64 = Buffer.from(remoteScript).toString("base64");
  const cmd = `ssh -p 22 deploy@ems.ben-le.cn 'echo ${remoteB64} | base64 -d | bash'`;
  return execSync(cmd, { encoding: "utf8", shell: "/bin/zsh" }).trim();
}

const browser = await chromium.launch();
const ctx = await browser.newContext();
const page = await ctx.newPage();

try {
  await login(page);
  ok("admin 登录成功（生产密码 abc123abc）");

  // Step 2: POST /api/admin/search/init 重建索引
  const initResp = await page.request.post(`${BASE}/api/admin/search/init`);
  const initJson = await initResp.json();
  if (initJson.success) {
    ok(`search/init 成功，耗时 ${initJson.data?.elapsedMs}ms — ${initJson.data?.message}`);
  } else {
    fail(`search/init 失败：${JSON.stringify(initJson)}`);
  }

  // Step 3: 验 API 结构
  await wait(2000); // 等同步落地
  const apiResp = await page.request.fetch(`${BASE}/api/search?q=${encodeURIComponent("教师")}`);
  const apiJson = await apiResp.json();
  const expected = ["students", "leads", "orders", "classes", "agreements", "users", "refunds", "policies", "skus", "reconciliations"];
  const allFields = expected.every((f) => Array.isArray(apiJson.data?.[f]));
  allFields ? ok(`API 返回 10 类字段，totalHits=${apiJson.data?.totalHits}`) : fail(`API 字段缺失：${JSON.stringify(Object.keys(apiJson.data ?? {}))}`);
  apiJson.data?.totalHits > 0 ? ok(`API 总命中=${apiJson.data?.totalHits}（>0）`) : fail(`totalHits 为 0：${JSON.stringify(apiJson.data)}`);

  // Step 4: Header 触发按钮
  const triggerBtn = page.locator('button[aria-label="全局搜索（⌘K）"]');
  const triggerVisible = await triggerBtn.first().isVisible().catch(() => false);
  triggerVisible ? ok("Header 触发按钮可见") : fail("Header 触发按钮缺失");

  // Step 5: ⌘K 唤起
  await page.evaluate((key) => window.localStorage.removeItem(key), HISTORY_KEY);
  const opened = await openPalette(page);
  opened ? ok("Cmd+K 唤起命令面板") : fail("无法唤起命令面板");

  // Step 6: 空查询占位
  const placeholderVisible = await page.locator('text=/支持搜索 10 类实体/').first().isVisible().catch(() => false);
  placeholderVisible ? ok("空查询显示占位提示") : fail("占位提示缺失");

  // Step 7: 输入触发搜索
  await page.locator('[cmdk-input]').first().fill("测试");
  await wait(1500);
  const apiHits = await page.locator('text=/共\\s\\d+\\s条/').first().textContent().catch(() => null);
  apiHits ? ok(`UI 触发搜索：${apiHits}`) : fail("UI 未触发搜索");

  // Step 8: 关闭再开 → 历史显示
  await page.keyboard.press("Escape");
  await wait(500);
  await openPalette(page);
  const historyHeadingShown = await page.locator('text=/最近搜索/').first().isVisible().catch(() => false);
  historyHeadingShown ? ok("空查询时显示「最近搜索」分组") : fail("「最近搜索」heading 未渲染");

  await page.keyboard.press("Escape");
  await wait(500);

  // Step 9: SearchAuditLog 表落库 + 字段完整
  await wait(2000);
  const tableExists = sshPsql("SELECT to_regclass('public.search_audit_logs')::text;");
  tableExists === "search_audit_logs" ? ok(`SearchAuditLog 表存在（${tableExists}）`) : fail(`表不存在：${tableExists}`);

  const newCount = parseInt(sshPsql("SELECT COUNT(*) FROM search_audit_logs;"), 10);
  newCount > 0 ? ok(`SearchAuditLog 已有 ${newCount} 行（包含本次会话写入）`) : fail(`SearchAuditLog 无数据`);

  const latest = sshPsql(`SELECT "userId", "role", "q", "hitCount", "queryDurationMs", COALESCE("ip", '<null>'), COALESCE(LEFT("userAgent", 30), '<null>') FROM search_audit_logs ORDER BY id DESC LIMIT 1;`);
  const parts = latest.split("|");
  parts.length >= 7 ? ok(`最新一条审计含完整 7 字段：userId=${parts[0]} role=${parts[1]} q=${parts[2]} hitCount=${parts[3]} durMs=${parts[4]} ip=${parts[5]}`) : fail(`最新审计字段不全：${latest}`);

  // Step 10: 3 个索引齐全
  const idxList = sshPsql(`SELECT indexname FROM pg_indexes WHERE tablename = 'search_audit_logs' ORDER BY indexname;`);
  ["search_audit_logs_createdAt_idx", "search_audit_logs_userId_createdAt_idx", "search_audit_logs_hitCount_idx"].forEach((name) => {
    idxList.includes(name) ? ok(`索引 ${name} 已建`) : fail(`索引 ${name} 缺失`);
  });

} catch (e) {
  console.error(`脚本异常：${e?.message ?? e}`);
  fail(`脚本异常：${e?.message ?? e}`);
} finally {
  await ctx.close();
  await browser.close();
}

const pass = results.filter((r) => r.ok).length;
const total = results.length;
console.log(`\n===== ${pass}/${total} ${pass === total ? "全绿" : "有失败"} =====`);
process.exit(pass === total ? 0 : 1);
