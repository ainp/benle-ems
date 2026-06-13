import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证：Phase 2 SKU 期模板配置
// 断言：
//  A) POST /api/courses/:id/skus 支持 periodTemplates，SKU.period 自动汇总
//  B) 不传 periodTemplates 应被 Zod 拒
//  C) PUT /api/skus/:id 整批替换期模板
//  D) GET /api/courses/:id 返回期模板嵌套结构
//  E) /settings UI 看到"新增规格"按钮 + Sheet 打开后有 4 个季节 checkbox

import { chromium } from "playwright";

const BASE = "https://ems.ben-le.cn";
const USER = "admin";
const PASS = adminPass();
const TAG = `p2_${Date.now().toString(36)}`;

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  const failures = [];
  const log = (msg) => console.log(msg);

  await page.goto(`${BASE}/login`);
  await page.fill('input[type="text"], input[name="username"]', USER);
  await page.fill('input[type="password"]', PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  log(`✅ 登录完成`);

  async function api(path, init) {
    return page.evaluate(async ([p, i]) => {
      const r = await fetch(p, {
        ...(i ?? {}),
        headers: { "Content-Type": "application/json", ...((i?.headers) ?? {}) },
      });
      const t = await r.text();
      try { return { status: r.status, body: JSON.parse(t) }; } catch { return { status: r.status, body: t }; }
    }, [path, init]);
  }

  // 准备：拿一个分类 + 新建一个临时课程
  const catRes = await api("/api/categories");
  const categoryId = catRes.body?.data?.[0]?.id;
  if (!categoryId) throw new Error("无可用分类");
  const courseRes = await api("/api/courses", {
    method: "POST",
    body: JSON.stringify({ name: `P2课程-${TAG}`, categoryId, status: 1 }),
  });
  if (!courseRes.body?.success) throw new Error(`建课失败: ${JSON.stringify(courseRes.body)}`);
  const courseId = courseRes.body.data.id;
  log(`  临时课程 id=${courseId}`);

  // 准备：创建一个临时教材商品，用于 textbookGoodsId 绑定
  const tbRes = await api("/api/goods", {
    method: "POST",
    body: JSON.stringify({
      name: `P2教材-${TAG}`, categoryType: "material",
      price: 10000, status: 1, sort: 999,
    }),
  });
  const textbookId = tbRes.body?.data?.id;
  if (!textbookId) throw new Error(`建教材失败: ${JSON.stringify(tbRes.body)}`);
  log(`  临时教材 id=${textbookId}`);

  // --- A) 创建 SKU 带期模板 ---
  log("\n--- A) 创建 SKU 带期模板 ---");
  const sku1 = await api(`/api/courses/${courseId}/skus`, {
    method: "POST",
    body: JSON.stringify({
      name: `年报-${TAG}`,
      price: 90000, priceB: 80000,
      periodTemplates: [
        { seqNo: 1, allowedSeasons: ["spring"], periodHours: 30, tuition: 22500, textbookGoodsId: textbookId, textbookPrice: 10000 },
        { seqNo: 2, allowedSeasons: ["summer"], periodHours: 30, tuition: 22500, textbookGoodsId: textbookId, textbookPrice: 0 },
        { seqNo: 3, allowedSeasons: ["autumn"], periodHours: 30, tuition: 22500, textbookGoodsId: textbookId, textbookPrice: 10000 },
        { seqNo: 4, allowedSeasons: ["winter"], periodHours: 30, tuition: 22500, textbookGoodsId: textbookId, textbookPrice: 0 },
      ],
    }),
  });
  if (!sku1.body?.success) {
    failures.push(`A1. 创建 SKU 失败: ${JSON.stringify(sku1.body)}`);
  } else {
    const s = sku1.body.data;
    log(`  SKU id=${s.id} period=${s.period} 期数=${s.periodTemplates.length}`);
    if (s.period !== 120) failures.push(`A2. period 汇总应为 120，实际 ${s.period}`);
    if (s.periodTemplates.length !== 4) failures.push(`A3. 期数应为 4，实际 ${s.periodTemplates.length}`);
    if (s.periodTemplates[0].allowedSeasons !== "spring") failures.push(`A4. 季节存储应为 "spring"，实际 ${s.periodTemplates[0].allowedSeasons}`);
    if (s.periodTemplates[1].textbookPrice !== 0) failures.push(`A5. 第2期教材金额应 0`);
    if (!failures.some((f) => f.startsWith("A"))) log("✅ A) 创建带 4 期模板 SKU 通过，period 自动汇总");
  }
  const createdSkuId = sku1.body?.data?.id;

  // --- B) 缺 periodTemplates 应被拒 ---
  log("\n--- B) 缺 periodTemplates 应被拒 ---");
  const skuBad = await api(`/api/courses/${courseId}/skus`, {
    method: "POST",
    body: JSON.stringify({ name: "bad", price: 1000 }),
  });
  if (skuBad.body?.success) {
    failures.push(`B1. 缺 periodTemplates 竟然创建成功了: ${JSON.stringify(skuBad.body)}`);
  } else {
    log(`✅ B) 缺 periodTemplates 被拒: ${skuBad.body?.error?.message}`);
  }

  // --- C) PUT 整批替换 ---
  log("\n--- C) PUT 整批替换 ---");
  if (createdSkuId) {
    const putRes = await api(`/api/skus/${createdSkuId}`, {
      method: "PUT",
      body: JSON.stringify({
        name: `年报-${TAG}-改`,
        price: 100000,
        periodTemplates: [
          { seqNo: 1, allowedSeasons: ["spring", "autumn"], periodHours: 30, tuition: 30000, textbookGoodsId: textbookId, textbookPrice: 10000 },
          { seqNo: 2, allowedSeasons: ["summer", "winter"], periodHours: 30, tuition: 30000, textbookGoodsId: textbookId, textbookPrice: 0 },
        ],
      }),
    });
    if (!putRes.body?.success) {
      failures.push(`C1. PUT 失败: ${JSON.stringify(putRes.body)}`);
    } else {
      const s = putRes.body.data;
      log(`  替换后 period=${s.period} 期数=${s.periodTemplates.length}`);
      if (s.period !== 60) failures.push(`C2. period 应 60，实际 ${s.period}`);
      if (s.periodTemplates.length !== 2) failures.push(`C3. 期数应 2，实际 ${s.periodTemplates.length}`);
      if (s.periodTemplates[0].allowedSeasons !== "spring,autumn") failures.push(`C4. 季节存储应 "spring,autumn"，实际 ${s.periodTemplates[0].allowedSeasons}`);
      if (!failures.some((f) => f.startsWith("C"))) log("✅ C) PUT 整批替换生效");
    }
  }

  // --- D) GET /api/courses/:id 带期模板 ---
  log("\n--- D) GET 课程详情 ---");
  const detail = await api(`/api/courses/${courseId}`);
  const firstSku = detail.body?.data?.skus?.[0];
  if (!firstSku?.periodTemplates) {
    failures.push(`D1. GET 课程详情未返回 periodTemplates`);
  } else {
    log(`✅ D) GET 课程详情返回 ${firstSku.periodTemplates.length} 期模板`);
  }

  // --- E) UI 层 ---
  log("\n--- E) /settings UI ---");
  await page.goto(`${BASE}/settings`);
  await page.waitForTimeout(1500);
  // 切到课程 tab
  const courseTab = page.locator("[role='tab']", { hasText: /课程/ }).first();
  if (await courseTab.count()) { await courseTab.click(); await page.waitForTimeout(500); }

  // 在课程列表里找到 P2课程
  const row = page.locator("tr", { hasText: `P2课程-${TAG}` }).first();
  const rowExist = await row.count();
  if (!rowExist) {
    failures.push(`E1. 课程列表未显示 P2课程`);
  } else {
    log(`  找到课程行`);
    await row.getByRole("button", { name: "规格" }).click();
    await page.waitForTimeout(500);
    // SKU 对话框应显示 "新增规格" 按钮 + 列表
    const skuDialog = page.locator("[role='dialog']").filter({ hasText: "管理课时规格" }).first();
    const dlgText = await skuDialog.innerText();
    if (!dlgText.includes("新增规格")) failures.push(`E2. SKU 对话框无"新增规格"按钮`);
    if (!dlgText.includes("总课时")) failures.push(`E3. SKU 对话框无"总课时"列`);
    if (!dlgText.includes("期配置")) failures.push(`E4. SKU 对话框无"期配置"列`);

    // 点"新增规格"打开 Sheet
    await skuDialog.getByRole("button", { name: "新增规格" }).click();
    await page.waitForTimeout(500);
    // 断言 Sheet 中出现 4 个季节
    const pageText = await page.locator("body").innerText();
    const hasAllSeasons = ["春", "暑", "秋", "寒"].every((k) => pageText.includes(k));
    if (!hasAllSeasons) failures.push(`E5. Sheet 未同时显示 春/暑/秋/寒 checkbox`);
    else log("✅ E) Sheet 内有 4 个季节 checkbox");

    // 关 Sheet
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
  }

  // --- 清理 ---
  log("\n--- 清理 ---");
  if (createdSkuId) {
    const del = await api(`/api/skus/${createdSkuId}`, { method: "DELETE" });
    log(`  删 SKU: ${JSON.stringify(del.body)}`);
  }
  await api(`/api/goods?id=${textbookId}`, { method: "DELETE" });
  await api(`/api/courses/${courseId}`, { method: "DELETE" });

  log("\n========== 结果 ==========");
  if (failures.length === 0) {
    log("🎉 全部 Phase 2 断言通过");
    process.exitCode = 0;
  } else {
    log(`❌ ${failures.length} 条断言失败:`);
    for (const f of failures) log(`  - ${f}`);
    process.exitCode = 1;
  }
  await browser.close();
})().catch((e) => {
  console.error("❌ 验证脚本异常:", e);
  process.exit(1);
});
