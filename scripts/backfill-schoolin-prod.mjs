#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
/**
 * prod 存量数据回填 — 默认 dry-run，需 --apply 才实际写入
 *
 * 用法：
 *   node scripts/backfill-schoolin-prod.mjs           # dry-run（默认）
 *   node scripts/backfill-schoolin-prod.mjs --apply   # 实际写入
 */

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();
const APPLY = process.argv.includes("--apply");

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext();
  const page = await ctx.newPage();

  console.log(`=== prod 回填 SchoolIn 归一化 ${APPLY ? "（实际写入）" : "（dry-run 预览）"} ===`);
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"]', ADMIN_USER);
  await page.fill('input[name="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 30000 }).catch(() => {});
  console.log("✅ admin 已登录");

  const dryRun = APPLY ? "false" : "true";
  const res = await page.evaluate(async (url) => {
    const r = await fetch(url, { method: "POST" });
    return { status: r.status, body: await r.json() };
  }, `/api/admin/backfill-schoolin-normalized?dryRun=${dryRun}`);

  console.log(`\nHTTP ${res.status}`);
  if (!res.body?.success) {
    console.error("❌ 回填失败:", res.body);
    await browser.close();
    process.exit(1);
  }
  const d = res.body.data;
  console.log(`\n扫描 student_details: ${d.scanned}`);
  console.log(`${APPLY ? "已写入" : "将写入"} 行: ${APPLY ? d.updated : d.wouldUpdate}`);
  console.log(`未识别学生总数: ${d.unrecognizedTotal}`);
  if (d.unrecognizedSample?.length) {
    console.log(`\n未识别样本（前 ${d.unrecognizedSample.length} 条）:`);
    d.unrecognizedSample.slice(0, 20).forEach((s) => {
      console.log(`  ${s.studentId}  grade="${s.grade ?? ""}"  schoolClass="${s.schoolClass ?? ""}"`);
    });
  }

  if (!APPLY) {
    console.log(`\nℹ️  这是 dry-run。如需实际写入，加 --apply 参数重跑。`);
  } else {
    console.log(`\n✅ 回填完成。建议立刻跑 verify-schoolin-prod.mjs 验证。`);
  }

  await browser.close();
})();
