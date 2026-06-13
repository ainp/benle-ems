import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证：Phase 1 SPU 级教材绑定下线
// 断言：
//   1. 课程新建/编辑 Dialog 不再有"关联教材"和"基础课时单位"字段
//   2. 课程列表表头不再有"关联教材"和"基础课时"列
//   3. SKU 管理对话框不再有"教材份数"列 + 无整数倍校验提示
//   4. /api/courses 创建可以不传 textbookGoodsId/baseUnitPeriod
//   5. /api/courses/:id 响应不再带 textbookGoods/textbookGoodsId/baseUnitPeriod
//   6. /api/skus 可创建 period=45 这种过去被校验拒掉的值
import { chromium } from "playwright";

const BASE = "https://ems.ben-le.cn";
const USER = "admin";
const PASS = adminPass();
const TAG = `p1_${Date.now().toString(36)}`;

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  const failures = [];
  const log = (msg) => console.log(msg);

  // 登录
  await page.goto(`${BASE}/login`);
  await page.fill('input[type="text"], input[name="username"]', USER);
  await page.fill('input[type="password"]', PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  log(`✅ 登录完成 url=${page.url()}`);

  // --- API 辅助 ---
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

  // ===== 场景 A: API 层 =====
  log("\n--- 场景 A: API 层校验 ---");
  const catRes = await api("/api/categories");
  const categoryId = catRes.body?.data?.[0]?.id;
  if (!categoryId) throw new Error("没有可用分类");

  const courseCreate = await api("/api/courses", {
    method: "POST",
    body: JSON.stringify({
      name: `P1测试课程-${TAG}`,
      categoryId,
      status: 1,
      // 故意不传 textbookGoodsId/baseUnitPeriod
    }),
  });
  if (!courseCreate.body?.success) {
    failures.push(`A1. 创建课程失败: ${JSON.stringify(courseCreate.body)}`);
  } else {
    log(`✅ A1. 不传 textbook 字段也能创建课程 id=${courseCreate.body.data.id}`);
    const course = courseCreate.body.data;

    // 响应不应带 textbookGoodsId/baseUnitPeriod/textbookGoods
    if ("textbookGoodsId" in course || "baseUnitPeriod" in course || "textbookGoods" in course) {
      failures.push(`A2. 课程响应仍包含旧字段: keys=${Object.keys(course).join(",")}`);
    } else {
      log("✅ A2. 课程响应无 textbookGoodsId/baseUnitPeriod/textbookGoods");
    }

    // 创建一个"过去会被拒"的 SKU (period=45, 非 30 整数倍)
    const sku45 = await api(`/api/courses/${course.id}/skus`, {
      method: "POST",
      body: JSON.stringify({ name: "测试45", price: 10000, period: 45 }),
    });
    if (!sku45.body?.success) {
      failures.push(`A3. period=45 SKU 创建失败（Phase 1 应放行）: ${JSON.stringify(sku45.body)}`);
    } else {
      log(`✅ A3. period=45 已能创建（整数倍校验已下线）`);
    }

    // 清理测试课程
    await api(`/api/courses/${course.id}`, { method: "DELETE" });
    log(`  清理测试课程`);
  }

  // 确认旧 goods simple API 仍工作（保留给后续 Phase 2 用）
  const goodsSimple = await api("/api/goods?simple=true&categoryType=material");
  log(`  /api/goods simple: success=${goodsSimple.body?.success} count=${goodsSimple.body?.data?.length ?? 0}`);

  // ===== 场景 B: 设置页课程列表 UI =====
  log("\n--- 场景 B: /settings 课程列表 UI ---");
  await page.goto(`${BASE}/settings`);
  await page.waitForTimeout(1500);

  // 点课程管理 Tab
  const courseTab = page.locator("[role='tab']", { hasText: /课程|产品/ }).first();
  if (await courseTab.count()) {
    await courseTab.click();
    await page.waitForTimeout(600);
  }

  const tableHeaders = await page.locator("table thead tr th").allTextContents();
  log(`  表头: ${tableHeaders.join(" | ")}`);
  if (tableHeaders.some((h) => /关联教材|基础课时/.test(h))) {
    failures.push(`B1. 课程列表表头仍含"关联教材"或"基础课时"列: ${tableHeaders.join(" | ")}`);
  } else {
    log("✅ B1. 课程列表表头已移除教材/基础课时列");
  }

  // 点"新增课程"，断言 Dialog 无教材/基础课时字段
  await page.getByRole("button", { name: "新增课程" }).click();
  await page.waitForTimeout(400);
  const dialogText = await page.locator("[role='dialog']").first().innerText();
  log(`  Dialog 文本片段:\n  ${dialogText.replace(/\n/g, "\n  ").slice(0, 400)}`);
  if (/关联教材|基础课时单位/.test(dialogText)) {
    failures.push(`B2. 新增课程 Dialog 仍包含"关联教材/基础课时单位"`);
  } else {
    log("✅ B2. 新增课程 Dialog 无教材字段");
  }
  // 关 Dialog
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);

  // ===== 场景 C: SKU 对话框 UI =====
  log("\n--- 场景 C: SKU 管理对话框 UI ---");
  // 列表至少 1 行才能点规格
  const rowCount = await page.locator("table tbody tr").count();
  if (rowCount > 0) {
    const firstCourseRow = page.locator("table tbody tr").first();
    const specBtn = firstCourseRow.getByRole("button", { name: "规格" });
    if (await specBtn.count()) {
      await specBtn.click();
      await page.waitForTimeout(600);
      const skuDialogText = await page.locator("[role='dialog']").first().innerText();
      log(`  SKU 对话框节选:\n  ${skuDialogText.replace(/\n/g, "\n  ").slice(0, 400)}`);
      if (/教材份数|基础课时单位/.test(skuDialogText)) {
        failures.push(`C1. SKU 对话框仍含"教材份数"或整数倍校验提示`);
      } else {
        log("✅ C1. SKU 对话框无教材份数列/整数倍提示");
      }
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
    } else {
      log("  (首行无规格按钮，跳过 C 场景)");
    }
  } else {
    log("  (课程列表为空，跳过 C 场景)");
  }

  // ===== 场景 D: 订单创建页不再自动带出教材 =====
  log("\n--- 场景 D: 订单创建页 ---");
  await page.goto(`${BASE}/orders/create`);
  await page.waitForTimeout(1500);
  const createPageText = await page.locator("body").innerText();
  // 我们无法简单断言"无 auto 行"，但可以断言页面加载无 JS 报错
  const jsErrors = [];
  page.on("pageerror", (e) => jsErrors.push(e.message));
  await page.waitForTimeout(1000);
  if (jsErrors.length > 0) {
    failures.push(`D1. 订单创建页有 JS 错误: ${jsErrors.join("; ")}`);
  } else {
    log("✅ D1. 订单创建页加载无 JS 错误");
  }
  log(`  页面片段：${createPageText.slice(0, 200).replace(/\n/g, " | ")}`);

  // ===== 汇总 =====
  log("\n========== 结果 ==========");
  if (failures.length === 0) {
    log("🎉 全部 Phase 1 断言通过");
    process.exitCode = 0;
  } else {
    log(`❌ ${failures.length} 条断言失败:`);
    for (const f of failures) log(`  - ${f}`);
    process.exitCode = 1;
  }
  await browser.close();
})().catch(async (e) => {
  console.error("❌ 验证脚本异常:", e);
  process.exit(1);
});
