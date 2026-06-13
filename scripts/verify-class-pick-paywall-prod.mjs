#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证（prod 只读）：选班入口的 status 守卫已生效
//
// 仅做无破坏性的 API 探针：
//   A) 在 prod 找一个 status=0 的活跃订单 → 调 PATCH 选班 API → 期望 400 + 提示
//   B) 在 prod 找一个 status=5/10 已支付订单期 → 调 PATCH classId=null（取消排班，幂等）→ 期望 200 或回到原状
//      （仅当该期当前 classId=null 时跳过避免破坏数据）

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

function prodPrismaExec(script) {
  const wrapped = `
    const { PrismaClient } = require('@prisma/client');
    const p = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
    (async () => { ${script} await p.$disconnect(); })().catch(e => { console.error(e); process.exit(1); });`;
  const b64 = Buffer.from(wrapped).toString("base64");
  return execSync(
    `ssh deploy@ems.ben-le.cn "docker exec app-claude node -e \\"eval(Buffer.from('${b64}','base64').toString())\\""`,
    { encoding: "utf8" },
  ).trim();
}

(async () => {
  // 找一个 prod 上 status=0 待支付订单的最早期（如果有）
  const out = prodPrismaExec(`
    const per = await p.orderItemPeriod.findFirst({
      where: {
        refundedAt: null, consumedHours: 0,
        orderItem: { order: { status: 0, deletedAt: null } },
      },
      select: { id: true, orderItem: { select: { orderId: true, courseId: true } } },
    });
    console.log('FOUND:' + JSON.stringify(per));
  `);
  const m = out.match(/FOUND:(\{.+\}|null)/);
  const per0 = m && m[1] !== "null" ? JSON.parse(m[1]) : null;
  const per0Id = per0?.id ?? null;
  note(`prod status=0 candidate per0=${per0Id ?? "(none)"}`);

  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  await page.goto(`${BASE}/classes`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  const sessionCheck = await page.evaluate(async () => {
    const r = await fetch("/api/campuses?simple=true");
    return { status: r.status };
  });
  if (sessionCheck.status !== 200) { fail(`prod session 未就绪：${JSON.stringify(sessionCheck)}`); await browser.close(); return; }
  ok(`prod 登录 ${ADMIN_USER} 成功`);

  // ========== 断言 A：status=0 PATCH 选班被拒 ==========
  if (per0Id) {
    // 先找一个该课程的班级 id（不实际写入：classId 用任意 cuid 触发的报错应该是"订单尚未支付"）
    const r = await page.evaluate(async ({ periodId }) => {
      const r = await fetch(`/api/order-item-periods/${periodId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ classId: "fake-class-id-probe" }),
      });
      return { status: r.status, body: await r.json().catch(() => null) };
    }, { periodId: per0Id });
    if (r.status !== 200 && r.body?.error?.message?.includes("订单尚未支付")) {
      ok(`断言 A：prod status=0 选班被拒绝（${r.body.error.message}）`);
    } else if (r.status !== 200 && r.body?.error?.message?.includes("班级不存在")) {
      fail(`断言 A：prod 报"班级不存在"而非"订单尚未支付"——status 守卫未触发`);
    } else {
      fail(`断言 A 异常：status=${r.status} body=${JSON.stringify(r.body)}`);
    }
  }

  // ========== 断言 B：UI 验证新建订单页面无"暂不排班"文案 ==========
  await page.goto(`${BASE}/orders/create`);
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
  const bodyText = await page.evaluate(() => document.body.innerText);
  if (!bodyText.includes("暂不排班") && !bodyText.includes("请为每期选择班级")) {
    ok(`断言 B：prod 新建订单页面无"暂不排班/选择班级"文案`);
  } else {
    fail(`断言 B：prod 页面仍含选班文案`);
  }

  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
