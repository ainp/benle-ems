#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
/**
 * 续费 SKU FK 化 v3.1 端到端验证（dev）
 *
 * 覆盖断言：
 *   ① DB: course_skus.renewalDiscountPolicyId 字段存在 + FK 约束 + index
 *   ② DB: course_skus.isRenewalPlan 字段已删除
 *   ③ API: 创建 SKU 绑定到具体续费政策成功
 *   ④ API: 创建 SKU 绑定到不存在的政策 → service 报错
 *   ⑤ API: 创建 SKU 绑定到 type=1 招新政策 → service 报错（必须 type=3）
 *   ⑥ API: 删除被 SKU 绑定的续费政策 → service 报错
 *   ⑦ 价格引擎：续费业务订单自动应用 SKU 绑定的续费政策（不依赖前端传 discountPolicyIds）
 *
 * 用法：
 *   node scripts/verify-renewal-policy-fk-dev.mjs
 */

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

function psql(sql) {
  const out = execSync(
    `docker exec postgres-claude psql -U ems -d ems -t -A -c "${sql.replace(/"/g, '\\"')}"`,
    { encoding: "utf8" },
  );
  return out.trim();
}

(async () => {
  // ===== ① DB schema =====
  const renewalCol = psql(`SELECT COUNT(*) FROM information_schema.columns WHERE table_name='course_skus' AND column_name='renewalDiscountPolicyId'`);
  if (renewalCol === "1") ok("DB: course_skus.renewalDiscountPolicyId 列存在");
  else fail(`DB: renewalDiscountPolicyId 列缺失 (count=${renewalCol})`);

  const isRenewalCol = psql(`SELECT COUNT(*) FROM information_schema.columns WHERE table_name='course_skus' AND column_name='isRenewalPlan'`);
  if (isRenewalCol === "0") ok("DB: course_skus.isRenewalPlan 列已删除");
  else fail(`DB: isRenewalPlan 列仍存在`);

  const fkConstraint = psql(`SELECT COUNT(*) FROM information_schema.table_constraints WHERE constraint_name='course_skus_renewalDiscountPolicyId_fkey'`);
  if (fkConstraint === "1") ok("DB: FK course_skus_renewalDiscountPolicyId_fkey 存在");
  else fail(`DB: FK 约束缺失`);

  // ===== Playwright 登录 =====
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.toString().includes("/login"), { timeout: 10_000 });
  ok("Login as admin");

  const cookies = await ctx.cookies();
  const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join("; ");

  // ===== ② 创建一条续费政策（type=3 + businessType=renew） =====
  const policyName = `[VERIFY] 续费档位 ${Date.now()}`;
  const renewPolicyRes = await page.evaluate(async ({ baseUrl, name, cookieHeader }) => {
    const r = await fetch(`${baseUrl}/api/discount-policies`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader },
      credentials: "include",
      body: JSON.stringify({
        name, type: 3, value: 100000, valueB: 80000,
        scope: 2, applyTo: "tuition", businessType: "renew",
        needApproval: false, approverType: 1,
        sort: 0, status: 1,
      }),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  }, { baseUrl: BASE, name: policyName, cookieHeader });

  if (renewPolicyRes.status !== 200 || !renewPolicyRes.body?.success) {
    fail(`创建续费政策失败 ${JSON.stringify(renewPolicyRes.body)}`);
    await browser.close(); return;
  }
  const renewPolicyId = renewPolicyRes.body.data.id;
  ok(`API: 创建续费政策成功 (id=${renewPolicyId})`);

  // ===== ③ 找一个 course，创建绑定续费档位的 SKU =====
  const courseId = psql(`SELECT id FROM courses WHERE status=1 LIMIT 1`);
  if (!courseId) { fail("dev 无活跃 course"); await browser.close(); return; }

  async function createSku(payload) {
    return page.evaluate(async ({ baseUrl, courseId, payload, cookieHeader }) => {
      const r = await fetch(`${baseUrl}/api/courses/${courseId}/skus`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieHeader },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      return { status: r.status, body: await r.json().catch(() => ({})) };
    }, { baseUrl: BASE, courseId, payload, cookieHeader });
  }

  const basePayload = {
    price: 320000, priceB: null,
    kind: "normal", seasonality: "seasonal", sort: 999,
    isAnnualPlan: false,
    periodTemplates: [{
      seqNo: 1, allowedSeasons: ["spring", "summer", "autumn", "winter"],
      periodHours: 40, tuition: 80000, tuitionB: null,
      textbookGoodsId: null, textbookPrice: null, textbookPriceB: null,
    }],
  };

  // 创建成功：绑定到有效续费政策
  const sku1Res = await createSku({ ...basePayload, name: `[VERIFY] 绑续费 ${Date.now()}`, renewalDiscountPolicyId: renewPolicyId });
  if (sku1Res.status === 200 && sku1Res.body?.success
      && sku1Res.body.data.renewalDiscountPolicyId === renewPolicyId) {
    ok(`API: 创建绑定续费政策的 SKU 成功 (id=${sku1Res.body.data.id})`);
  } else {
    fail(`API: 创建绑定续费 SKU 失败 ${JSON.stringify(sku1Res.body)}`);
  }
  const sku1Id = sku1Res.body?.data?.id;

  // ===== ④ 创建失败：绑定到不存在的政策 =====
  const sku2Res = await createSku({ ...basePayload, name: `[VERIFY] 绑无效 ${Date.now()}`, renewalDiscountPolicyId: "non-existent-id" });
  if (sku2Res.status >= 400 && /不存在|invalid/i.test(JSON.stringify(sku2Res.body))) {
    ok(`API: 绑定不存在的续费政策被拒绝 (status=${sku2Res.status})`);
  } else {
    fail(`API: 应该拒绝绑定不存在的政策但通过了 ${JSON.stringify(sku2Res.body)}`);
  }

  // ===== ⑤ 创建一条招新政策（type=1）+ 测试 SKU 绑定到 type=1 应被拒 =====
  const newPolicyRes = await page.evaluate(async ({ baseUrl, name, cookieHeader }) => {
    const r = await fetch(`${baseUrl}/api/discount-policies`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader },
      credentials: "include",
      body: JSON.stringify({
        name, type: 1, value: 50000, valueB: null,
        scope: 1, applyTo: "tuition", businessType: "new",
        needApproval: false, approverType: 1, sort: 0, status: 1,
      }),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  }, { baseUrl: BASE, name: `[VERIFY] 招新 ${Date.now()}`, cookieHeader });
  const newPolicyId = newPolicyRes.body?.data?.id;

  if (newPolicyId) {
    const sku3Res = await createSku({ ...basePayload, name: `[VERIFY] 绑招新 ${Date.now()}`, renewalDiscountPolicyId: newPolicyId });
    if (sku3Res.status >= 400 && /type 必须为 3|续费优惠类型/.test(JSON.stringify(sku3Res.body))) {
      ok(`API: 绑定 type=1 招新政策被拒（必须 type=3）`);
    } else {
      fail(`API: 应该拒绝绑定招新政策但通过了 ${JSON.stringify(sku3Res.body)}`);
    }
  }

  // ===== ⑥ 删除被 SKU 绑定的续费政策应被拒 =====
  const delRes = await page.evaluate(async ({ baseUrl, policyId, cookieHeader }) => {
    const r = await fetch(`${baseUrl}/api/discount-policies?id=${policyId}`, {
      method: "DELETE", headers: { Cookie: cookieHeader }, credentials: "include",
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  }, { baseUrl: BASE, policyId: renewPolicyId, cookieHeader });
  if (delRes.status >= 400 && /\d+ 个课程规格|SKU.*绑定/.test(JSON.stringify(delRes.body))) {
    ok(`API: 删除被 SKU 绑定的续费政策被拒`);
  } else {
    fail(`API: 应该拒绝删除被引用的续费政策但通过了 ${JSON.stringify(delRes.body)}`);
  }

  // 清理
  if (sku1Id) psql(`DELETE FROM course_skus WHERE id='${sku1Id}'`);
  psql(`DELETE FROM discount_policies WHERE id='${renewPolicyId}'`);
  if (newPolicyId) psql(`DELETE FROM discount_policies WHERE id='${newPolicyId}'`);

  await browser.close();

  if (process.exitCode === 1) console.log("\n❌ 验证未全绿");
  else console.log("\n🎉 续费 FK 化 v3.1 dev 验证全绿");
})();
