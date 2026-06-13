#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 只读验证（prod）：班级 C202605153959 _count.schedules 应剔除已取消
//
// 用户报告：
//   - 班级排课列表数 = 45（含 30 节取消）
//   - 实际有效 15 节
//   - 期望：列表/详情计数显示 15

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();
const TARGET_NO = "C202605153959";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

(async () => {
  // 远程 DB 真实数据（ssh psql 只读）
  const sshOut = execSync(
    `ssh deploy@ems.ben-le.cn 'docker exec postgres-claude psql -U ems_prod -d ems -t -A -F"|" -c "SELECT c.id, c.no, c.name, (SELECT COUNT(*) FROM schedules s WHERE s.\\"classId\\"=c.id) AS total, (SELECT COUNT(*) FROM schedules s WHERE s.\\"classId\\"=c.id AND s.status=2) AS cancelled, (SELECT COUNT(*) FROM schedules s WHERE s.\\"classId\\"=c.id AND s.status<>2 AND s.\\"deletedAt\\" IS NULL) AS effective FROM classes c WHERE c.no='\\''${TARGET_NO}'\\'';"'`,
    { encoding: "utf8" },
  ).trim();
  if (!sshOut) { fail(`prod DB 查不到 ${TARGET_NO}`); return; }
  const [classId, no, name, total, cancelled, effective] = sshOut.split("|");
  note(`prod DB: id=${classId} no=${no} name=${name} total=${total} cancelled=${cancelled} effective=${effective}`);
  if (Number(total) !== 45 || Number(cancelled) !== 30 || Number(effective) !== 15) {
    note(`数字与用户报告不完全吻合（total/cancelled/effective），继续验证 _count 是否吻合 effective`);
  }
  const expected = Number(effective);

  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, ignoreHTTPSErrors: true });
  const page = await ctx.newPage();

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.goto(`${BASE}/classes`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  const sessionCheck = await page.evaluate(async () => {
    const r = await fetch("/api/campuses?simple=true");
    return { status: r.status };
  });
  if (sessionCheck.status !== 200) { fail(`session 未就绪：${JSON.stringify(sessionCheck)}`); await browser.close(); return; }
  ok(`登录 ${ADMIN_USER} 成功`);

  // 场景 1：班级列表 _count.schedules（需要先翻到这个班）
  const listResp = await page.evaluate(async ({ classId }) => {
    // 多翻几页找
    for (let pg = 1; pg <= 10; pg++) {
      const r = await fetch(`/api/classes?page=${pg}&pageSize=50`);
      const j = await r.json();
      const found = j.data?.find((c) => c.id === classId);
      if (found) return found;
      if (!j.data || j.data.length < 50) break;
    }
    return null;
  }, { classId });
  if (!listResp) {
    fail(`场景 1：班级列表未找到 ${classId}`);
  } else if (listResp._count?.schedules === expected) {
    ok(`场景 1：班级列表 _count.schedules = ${expected}（与有效排课数一致）`);
  } else {
    fail(`场景 1：_count.schedules = ${listResp._count?.schedules}（期望 ${expected}）`);
  }

  // 场景 2：班级详情 _count.schedules
  const detailResp = await page.evaluate(async ({ classId }) => {
    const r = await fetch(`/api/classes/${classId}`);
    return await r.json();
  }, { classId });
  if (detailResp?.success && detailResp.data?._count?.schedules === expected) {
    ok(`场景 2：班级详情 _count.schedules = ${expected}（正确）`);
  } else {
    fail(`场景 2：_count.schedules = ${detailResp?.data?._count?.schedules}（期望 ${expected}）`);
  }

  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
