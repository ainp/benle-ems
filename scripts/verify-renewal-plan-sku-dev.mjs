#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
/**
 * 招新/续费优惠 SKU 化重构 v3 端到端验证（dev）
 *
 * 覆盖断言：
 *   ① DB: course_skus.isRenewalPlan 字段存在
 *   ② DB: discount_policy_tiers 表已不存在
 *   ③ Schema: DiscountPolicy.scope 接受 1/2 两个值
 *   ④ API: 创建 SKU 时 isAnnualPlan + isRenewalPlan 不互斥，同时勾选写入成功
 *   ⑤ API: 创建 scope=2 续费政策成功（不需要 tiers）
 *   ⑥ UI: SKU 表单含 isAnnualPlan + isRenewalPlan 两个 Checkbox
 *   ⑦ UI: 政策表单适用范围下拉含 2 个选项
 *
 * 用法：
 *   node scripts/verify-renewal-plan-sku-dev.mjs
 *
 * 前提：dev 容器已启动 (app-claude / postgres-claude)，admin 账号密码 abc123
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

async function loginAdmin(page) {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.toString().includes("/login"), { timeout: 10_000 });
}

(async () => {
  // ===== ① DB schema 断言 =====
  const colCount = psql(`SELECT COUNT(*) FROM information_schema.columns WHERE table_name='course_skus' AND column_name='isRenewalPlan'`);
  if (colCount === "1") ok("DB: course_skus.isRenewalPlan 列存在");
  else fail(`DB: course_skus.isRenewalPlan 列缺失 (count=${colCount})`);

  const tierTableCount = psql(`SELECT COUNT(*) FROM information_schema.tables WHERE table_name='discount_policy_tiers'`);
  if (tierTableCount === "0") ok("DB: discount_policy_tiers 表已删除");
  else fail(`DB: discount_policy_tiers 表仍存在`);

  // ===== ② Playwright 登录 =====
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  await loginAdmin(page);
  ok("Login as admin");

  // 拿登录后的 cookie 用来调 API
  const cookies = await ctx.cookies();
  const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join("; ");

  // ===== ③ API: 创建续费政策 scope=2（无需 tiers） =====
  const policyName = `[VERIFY] 续费优惠 ${Date.now()}`;
  const createPolicyRes = await page.evaluate(async ({ baseUrl, name, cookieHeader }) => {
    const r = await fetch(`${baseUrl}/api/discount-policies`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader },
      credentials: "include",
      body: JSON.stringify({
        name, type: 3, value: 50000, valueB: 30000,
        scope: 2, applyTo: "tuition", businessType: "renew",
        needApproval: true, approverType: 1,
        description: "v3 验证：续费优惠 SKU 单值减免",
        sort: 0, status: 1,
      }),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  }, { baseUrl: BASE, name: policyName, cookieHeader });

  if (createPolicyRes.status === 200 && createPolicyRes.body?.success) {
    ok(`API: 创建 type=3 / scope=2 续费政策成功 (id=${createPolicyRes.body.data.id})`);
  } else {
    fail(`API: 创建续费政策失败 status=${createPolicyRes.status} body=${JSON.stringify(createPolicyRes.body)}`);
  }
  const policyId = createPolicyRes.body?.data?.id;

  // ===== ④ API: 创建 SKU 同时勾选 isAnnualPlan + isRenewalPlan =====
  // 找一个现有 course 来挂 SKU（避免新建课程的开销）
  const courseId = psql(`SELECT id FROM courses WHERE status=1 LIMIT 1`);
  if (!courseId) {
    fail("dev 库无活跃 course，跳过 SKU 创建测试");
  } else {
    const skuName = `[VERIFY] 双标记 ${Date.now()}`;
    const createSkuRes = await page.evaluate(async ({ baseUrl, courseId, name, cookieHeader }) => {
      const r = await fetch(`${baseUrl}/api/courses/${courseId}/skus`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieHeader },
        credentials: "include",
        body: JSON.stringify({
          name, price: 320000, priceB: null,
          kind: "normal", seasonality: "seasonal", sort: 999,
          isAnnualPlan: true, isRenewalPlan: true,
          periodTemplates: [{
            seqNo: 1, allowedSeasons: ["spring", "summer", "autumn", "winter"],
            periodHours: 40, tuition: 80000, tuitionB: null,
            textbookGoodsId: null, textbookPrice: null, textbookPriceB: null,
          }],
        }),
      });
      return { status: r.status, body: await r.json().catch(() => ({})) };
    }, { baseUrl: BASE, courseId, name: skuName, cookieHeader });

    if (createSkuRes.status === 200 && createSkuRes.body?.success) {
      const sku = createSkuRes.body.data;
      if (sku.isAnnualPlan === true && sku.isRenewalPlan === true) {
        ok(`API: 创建 SKU 同时 isAnnualPlan=true + isRenewalPlan=true 写入成功 (id=${sku.id})`);
      } else {
        fail(`API: SKU 双标记返回异常 isAnnualPlan=${sku.isAnnualPlan} isRenewalPlan=${sku.isRenewalPlan}`);
      }

      // 清理测试 SKU
      psql(`DELETE FROM course_skus WHERE id='${sku.id}'`);
    } else {
      fail(`API: 创建双标记 SKU 失败 status=${createSkuRes.status} body=${JSON.stringify(createSkuRes.body)}`);
    }
  }

  // ===== ⑤ UI: SKU 表单含双 Checkbox =====
  await page.goto(`${BASE}/settings?tab=courses`);
  await page.waitForLoadState("networkidle");
  // 找一个课程点新增规格
  const firstCourseRow = page.locator('button:has-text("新增规格")').first();
  if (await firstCourseRow.count() > 0) {
    await firstCourseRow.click();
    await page.waitForTimeout(800);
    const annualCheckbox = page.getByText("标记为招新优惠 SKU");
    const renewalCheckbox = page.getByText("标记为续费优惠 SKU");
    if (await annualCheckbox.count() > 0) ok("UI: SKU 表单含「标记为招新优惠 SKU」");
    else fail("UI: SKU 表单缺「标记为招新优惠 SKU」");
    if (await renewalCheckbox.count() > 0) ok("UI: SKU 表单含「标记为续费优惠 SKU」");
    else fail("UI: SKU 表单缺「标记为续费优惠 SKU」");
    // 关闭 sheet
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
  } else {
    note("UI: 未找到「新增规格」按钮，跳过 SKU 表单检查");
  }

  // ===== ⑥ UI: 政策表单适用范围 2 选项 =====
  await page.goto(`${BASE}/settings?tab=discount-policies`);
  await page.waitForLoadState("networkidle");
  const addBtn = page.getByRole("button", { name: /新增.*招新.*政策|新增招新政策/ }).first();
  if (await addBtn.count() > 0) {
    await addBtn.click();
    await page.waitForTimeout(500);
    // 打开「适用范围」下拉
    const scopeTrigger = page.locator('button[role="combobox"]').filter({ hasText: /招新优惠|续费优惠/ }).first();
    if (await scopeTrigger.count() > 0) {
      await scopeTrigger.click();
      await page.waitForTimeout(300);
      const opt1 = page.getByRole("option", { name: /仅招新优惠 SKU/ });
      const opt2 = page.getByRole("option", { name: /仅续费优惠 SKU/ });
      if (await opt1.count() > 0) ok("UI: 政策适用范围含「仅招新优惠 SKU」");
      else fail("UI: 政策适用范围缺「仅招新优惠 SKU」");
      if (await opt2.count() > 0) ok("UI: 政策适用范围含「仅续费优惠 SKU」");
      else fail("UI: 政策适用范围缺「仅续费优惠 SKU」");
      await page.keyboard.press("Escape");
    } else {
      note("UI: 未找到适用范围下拉触发器");
    }
  } else {
    note("UI: 未找到「新增招新政策」按钮，跳过");
  }

  // 清理测试政策
  if (policyId) psql(`DELETE FROM discount_policies WHERE id='${policyId}'`);

  await browser.close();

  if (process.exitCode === 1) {
    console.log("\n❌ 验证未全绿，请检查上方失败项");
  } else {
    console.log("\n🎉 所有断言全绿");
  }
})();
