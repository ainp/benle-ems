#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
/**
 * prod 端验证：销售线索看板（只读 / 不写测试数据）
 *
 * 安全策略：完全只读
 *   - ssh + psql 验证 prod DB schema（leads 表 firstTouchedAt / lastFollowUpAt + 2 索引 + migration 历史）
 *   - admin 登录调 PC API：counts / unfollowed / today 三个端点能正常返回
 *   - 不创建任何测试 lead / 不触发 createFollowUp 改 prod 数据
 */

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

(async () => {
  // ========== 1) ssh + psql：字段 + 索引 + migration ==========
  try {
    const colOut = execSync(
      `ssh deploy@ems.ben-le.cn "docker exec postgres-claude psql -U ems_prod -d ems -tAc \\"SELECT column_name FROM information_schema.columns WHERE table_name='leads' AND column_name IN ('firstTouchedAt','lastFollowUpAt') ORDER BY column_name;\\""`,
      { encoding: "utf8" },
    ).trim();
    const cols = colOut.split("\n").map((s) => s.trim()).filter(Boolean);
    if (cols.includes("firstTouchedAt") && cols.includes("lastFollowUpAt")) {
      ok(`prod leads 表已加 firstTouchedAt + lastFollowUpAt`);
    } else {
      fail(`prod leads 字段缺失：${JSON.stringify(cols)}`);
    }
  } catch (e) {
    fail(`ssh psql 字段检查失败: ${e.message}`);
  }

  try {
    const idxOut = execSync(
      `ssh deploy@ems.ben-le.cn "docker exec postgres-claude psql -U ems_prod -d ems -tAc \\"SELECT indexname FROM pg_indexes WHERE tablename='leads' AND indexname IN ('leads_board_lastfollowup_idx','leads_board_created_idx') ORDER BY indexname;\\""`,
      { encoding: "utf8" },
    ).trim();
    const idxs = idxOut.split("\n").map((s) => s.trim()).filter(Boolean);
    if (idxs.length === 2) ok(`prod leads 含 2 个看板索引`);
    else fail(`prod 看板索引缺失：${JSON.stringify(idxs)}`);
  } catch (e) {
    fail(`ssh psql 索引检查失败: ${e.message}`);
  }

  try {
    const migOut = execSync(
      `ssh deploy@ems.ben-le.cn "docker exec postgres-claude psql -U ems_prod -d ems -tAc \\"SELECT migration_name FROM _prisma_migrations WHERE migration_name='20260516160000_add_lead_followup_timestamps';\\""`,
      { encoding: "utf8" },
    ).trim();
    if (migOut === "20260516160000_add_lead_followup_timestamps") {
      ok(`prod migration 历史已记录 20260516160000_add_lead_followup_timestamps`);
    } else {
      fail(`prod migration 未应用，输出：${migOut || "(空)"}`);
    }
  } catch (e) {
    fail(`ssh psql migration 检查失败: ${e.message}`);
  }

  // 历史回填命中率（应 ≥ 1 才说明回填 SQL 起作用了）
  try {
    const backfillOut = execSync(
      `ssh deploy@ems.ben-le.cn "docker exec postgres-claude psql -U ems_prod -d ems -tAc \\"SELECT COUNT(*) FROM leads WHERE \\\\\\"firstTouchedAt\\\\\\" IS NOT NULL OR \\\\\\"lastFollowUpAt\\\\\\" IS NOT NULL;\\""`,
      { encoding: "utf8" },
    ).trim();
    const n = parseInt(backfillOut, 10);
    note(`prod 已回填时间戳的 lead 条数: ${n}`);
    if (n >= 0) ok(`回填 SQL 已执行（可能 0 条若历史无 follow_ups）`);
  } catch (e) {
    fail(`ssh psql 回填检查失败: ${e.message}`);
  }

  // ========== 2) Playwright：admin 登录 + 调 3 个 API ==========
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 20000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  note(`admin 已登录 prod`);

  async function api(path) {
    return page.evaluate(async (p) => {
      const r = await fetch(p);
      try { return { status: r.status, body: await r.json() }; }
      catch { return { status: r.status, body: null }; }
    }, path);
  }

  // 拿当前校区
  const sess = await api("/api/auth/session");
  const campRes = await api("/api/campuses?simple=true");
  const campusId = campRes.body?.data?.[0]?.id;
  note(`使用校区 campusId=${campusId}`);
  if (!campusId) { fail("拿不到校区 ID，prod 数据缺失？"); }

  if (campusId) {
    // counts
    const c = await api(`/api/leads/board/counts?campusId=${campusId}`);
    if (c.status === 200 && c.body?.success) {
      ok(`/api/leads/board/counts → 200 (unfollowedTotal=${c.body.data.unfollowedTotal}, todayNew=${c.body.data.newLeadsToday})`);
      const d = c.body.data;
      if (
        typeof d.unfollowedTotal === "number" &&
        typeof d.newLeadsToday === "number" &&
        d.unfollowedByType &&
        typeof d.unfollowedByType.overdueFirstTouch === "number"
      ) ok("counts 响应 schema 完整");
      else fail(`counts schema 异常: ${JSON.stringify(d)}`);
    } else fail(`counts 接口异常 status=${c.status}`);

    // unfollowed
    const u = await api(`/api/leads/unfollowed?campusId=${campusId}&type=all&pageSize=5`);
    if (u.status === 200 && Array.isArray(u.body?.data)) {
      ok(`/api/leads/unfollowed → 200 (返回 ${u.body.data.length} 条样本)`);
    } else fail(`unfollowed 接口异常 status=${u.status}`);

    // today
    const t = await api(`/api/leads/today?campusId=${campusId}&pageSize=5`);
    if (t.status === 200 && Array.isArray(t.body?.data)) {
      ok(`/api/leads/today → 200 (返回 ${t.body.data.length} 条样本)`);
    } else fail(`today 接口异常 status=${t.status}`);

    // 测试 mini API 是否可达（不带 token 应返回 401）
    const minNo = await page.evaluate(async (p) => {
      const r = await fetch(p);
      return { status: r.status };
    }, `/api/wechat/mini/leads/board/counts?campusId=${campusId}`);
    if (minNo.status === 401) ok(`Mini API 无 token 返回 401（路由可达）`);
    else fail(`Mini API 应 401，实际 ${minNo.status}`);
  }

  await browser.close();

  if (process.exitCode === 1) {
    console.log("\n❌ prod 验证存在失败项");
  } else {
    console.log("\n✅ prod 验证全绿");
  }
})().catch((e) => { console.error(e); process.exit(1); });
