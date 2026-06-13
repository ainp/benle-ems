#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// 验证全局搜索"跨索引最佳匹配置顶 + 受控高亮"（dev）
//
// 覆盖（纯后端契约，前端高亮靠 DOM 顺序 + 受控 value，由人工/E2E 兜底）：
//   1. "吕金鉴"（精确员工，埋在学生/线索弱匹配之下）→ bestMatches[0] 必为该员工。
//   2. "吕金"（前缀）→ bestMatches[0] 仍为吕金鉴（鹤立鸡群）。
//   3. "吕"（单姓宽泛）→ bestMatches 为空（高分扎堆，不误置顶）。
//   4. 手机号精确 → 命中且不报错。
//
// 用法：
//   BASE=http://localhost:20300 ADMIN_USER=admin ADMIN_PASS=abc123abc \
//   node scripts/verify-search-best-match-dev.mjs

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

const browser = await chromium.launch();
const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
const page = await ctx.newPage();

async function search(q) {
  const res = await ctx.request.get(`${BASE}/api/search?q=${encodeURIComponent(q)}`, { timeout: 30000 });
  const j = await res.json();
  if (!j.success) throw new Error(`search "${q}" failed: ${JSON.stringify(j)}`);
  return j.data;
}

try {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.toString().includes("/login"), { timeout: 20000 });
  ok(`super_admin 登录成功 @ ${BASE}`);

  // ===== 1. "吕金鉴" 精确员工应置顶 =====
  const r1 = await search("吕金鉴");
  const best1 = r1.bestMatches?.[0];
  if (best1 && best1.kind === "users") {
    const u = r1.users.find((x) => x.id === best1.id);
    if (u && u.nickname === "吕金鉴") ok(`"吕金鉴" → bestMatches[0] = 员工 吕金鉴（score ${best1.score?.toFixed(3)}）`);
    else fail(`"吕金鉴" bestMatches[0] 是 users 但不是吕金鉴：${JSON.stringify(u)}`);
  } else {
    fail(`"吕金鉴" 未把员工置顶，bestMatches=${JSON.stringify(r1.bestMatches)}`);
  }
  // 旁证：员工组里确实有吕金鉴（数据在），且学生组也命中一堆"吕"（说明确实存在被埋风险）
  if (r1.users.some((u) => u.nickname === "吕金鉴")) ok("员工组含吕金鉴（数据存在）");
  else fail("员工组无吕金鉴 —— 数据缺失，验证前提不成立");
  if (r1.students.length > 0) ok(`学生组同时命中 ${r1.students.length} 条"吕"前缀（被埋风险真实存在）`);

  // ===== 2. "吕金" 前缀仍鹤立鸡群 =====
  const r2 = await search("吕金");
  const best2 = r2.bestMatches?.[0];
  if (best2 && best2.kind === "users" && r2.users.find((x) => x.id === best2.id)?.nickname === "吕金鉴") {
    ok(`"吕金" → bestMatches[0] = 吕金鉴（score ${best2.score?.toFixed(3)}）`);
  } else {
    fail(`"吕金" 未置顶吕金鉴，bestMatches=${JSON.stringify(r2.bestMatches)}`);
  }

  // ===== 3. "吕" 单姓宽泛 → 不置顶 =====
  const r3 = await search("吕");
  if (Array.isArray(r3.bestMatches) && r3.bestMatches.length === 0) {
    ok(`"吕" → bestMatches 为空（高分扎堆，未误置顶）`);
  } else {
    fail(`"吕" 误置顶：bestMatches=${JSON.stringify(r3.bestMatches)}`);
  }

  // ===== 4. 手机号精确 =====
  const r4 = await search("13603079156");
  if (r4.users.some((u) => u.nickname === "吕金鉴")) ok(`手机号"13603079156" → 命中吕金鉴（bestMatches 长度 ${r4.bestMatches.length}）`);
  else fail(`手机号未命中吕金鉴：${JSON.stringify(r4.users)}`);
} catch (e) {
  fail(`异常: ${e?.message ?? e}`);
} finally {
  await browser.close();
}
