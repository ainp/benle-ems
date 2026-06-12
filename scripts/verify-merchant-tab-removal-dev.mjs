/**
 * 验证：系统设置「收款账户」Tab 下线（入口收编到校区管理行内弹窗）
 *   1. /settings TabsList 不再渲染「收款账户」tab
 *   2. 旧深链 /settings?tab=merchant-accounts 兜底回默认 tab，内容区非空
 *   3. 校区管理行「收款账户」按钮仍可打开弹窗，且弹窗内已有账户行带「删除」按钮
 *   3c. 同渠道多账户（轮换池）全量渲染：临时建第二个微信账户 → 弹窗两行都可管理 + 「新增」常驻（建后清理）
 *   4. 底层 API /api/merchant-accounts 不受影响（仍 200）
 *
 * 跑法：DOTENV_CONFIG_PATH=.env.development.local npx tsx -r dotenv/config scripts/verify-merchant-tab-removal-dev.mjs
 */
import { chromium } from "playwright";
import { loginAs } from "./lib/playwright-login.mjs";

const BASE = process.env.BASE ?? "http://localhost:20300";

let pass = 0, failed = 0;
const ok = (m) => { console.log(`✅ ${m}`); pass++; };
const fail = (m) => { console.log(`❌ ${m}`); failed++; };
const note = (m) => console.log(`ℹ ${m}`);

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await loginAs(page, { base: BASE });

  // ===== 1. /settings 无「收款账户」tab =====
  await page.goto(`${BASE}/settings`);
  await page.waitForSelector('[role="tablist"]', { timeout: 15000 });
  const tabNames = await page.$$eval('[role="tab"]', (els) => els.map((e) => e.textContent?.trim()));
  note(`tabs: ${tabNames.join(" / ")}`);
  tabNames.includes("收款账户")
    ? fail("1. 「收款账户」tab 仍存在")
    : ok("1. 「收款账户」tab 已移除");
  tabNames.includes("校区管理") && tabNames.includes("转岗记录")
    ? ok("1b. 其余 tab（校区管理/转岗记录）未受影响")
    : fail(`1b. 其余 tab 异常: ${tabNames.join(",")}`);

  // ===== 2. 旧深链兜底 =====
  await page.goto(`${BASE}/settings?tab=merchant-accounts`);
  await page.waitForSelector('[role="tablist"]', { timeout: 15000 });
  await page.waitForTimeout(800);
  const activeTab = await page.$eval('[role="tab"][data-state="active"]', (e) => e.textContent?.trim()).catch(() => null);
  const activePanelText = await page.$eval('[role="tabpanel"][data-state="active"]', (e) => (e.textContent ?? "").trim()).catch(() => "");
  activeTab && activeTab !== "收款账户"
    ? ok(`2. 旧深链 ?tab=merchant-accounts 兜底到「${activeTab}」`)
    : fail(`2. 旧深链兜底失败 activeTab=${activeTab}`);
  activePanelText.length > 0
    ? ok("2b. 兜底后内容区非空")
    : fail("2b. 兜底后内容区为空白");

  // ===== 3. 校区管理行内弹窗 + 删除按钮 =====
  await page.goto(`${BASE}/settings?tab=campuses`);
  await page.waitForSelector("table tbody tr", { timeout: 15000 });
  // 找「印象城旗舰校区」行（dev 已有 YINXIANGCHENG 账户）；找不到就用第一行
  let row = page.locator("tbody tr", { hasText: "印象城旗舰校区" }).first();
  if ((await row.count()) === 0) row = page.locator("tbody tr").first();
  const rowName = (await row.locator("td").first().textContent())?.trim();
  await row.getByText("收款账户", { exact: true }).click();
  await page.waitForSelector('[role="dialog"]', { timeout: 10000 });
  const dialogTitle = await page.$eval('[role="dialog"] h2', (e) => e.textContent?.trim()).catch(() => "");
  dialogTitle?.includes("收款账户")
    ? ok(`3. 校区行「收款账户」弹窗正常打开（${rowName} → ${dialogTitle}）`)
    : fail(`3. 弹窗标题异常: ${dialogTitle}`);
  await page.waitForTimeout(1200); // 等账户加载
  const delBtns = await page.locator('[role="dialog"] button', { hasText: "删除" }).count();
  const hasAccountRow = await page.locator('[role="dialog"] button', { hasText: "编辑" }).count();
  if (hasAccountRow > 0) {
    delBtns > 0
      ? ok(`3b. 弹窗内已有账户行带「删除」按钮（编辑=${hasAccountRow} 删除=${delBtns}）`)
      : fail("3b. 弹窗内有账户行但无「删除」按钮");
  } else {
    note(`3b. ${rowName} 弹窗内无已配置账户行，跳过删除按钮断言（delBtns=${delBtns}）`);
  }

  // ===== 3c. 同渠道多账户全量渲染（轮换池场景，旧 Tab 下线后弹窗必须等价覆盖） =====
  // 取当前弹窗对应校区 id + 该校区微信账户数基准
  const campusInfo = await page.evaluate(async (name) => {
    const j = await (await fetch("/api/merchant-accounts")).json();
    const hit = (j.data || []).find((a) => a.campus?.name === name);
    if (!hit) return null;
    const wechatCount = (j.data || []).filter((a) => a.campusId === hit.campusId && a.channel === "wechat").length;
    return { campusId: hit.campusId, wechatCount };
  }, rowName);
  if (!campusInfo) {
    note("3c. 该校区无现存账户，跳过多账户断言");
  } else {
    const created = await page.evaluate(async (campusId) => {
      const r = await fetch("/api/merchant-accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ campusId, channel: "wechat", name: "TEMP-验证多账户勿用", status: 1 }),
      });
      return r.json();
    }, campusInfo.campusId);
    if (!created?.success) {
      fail(`3c. 临时账户创建失败: ${JSON.stringify(created?.error ?? created)}`);
    } else {
      try {
        // 关闭再重开弹窗刷新数据
        await page.keyboard.press("Escape");
        await page.waitForTimeout(400);
        await row.getByText("收款账户", { exact: true }).click();
        await page.waitForSelector('[role="dialog"]', { timeout: 10000 });
        await page.waitForTimeout(1200);
        const editBtns = await page.locator('[role="dialog"] button', { hasText: "编辑" }).count();
        const expectRows = hasAccountRow + 1; // 原有全部账户行 + 临时微信账户 1 行
        editBtns === expectRows
          ? ok(`3c. 同渠道多账户全量渲染（账户行=${editBtns}，含临时第 ${campusInfo.wechatCount + 1} 个微信账户）`)
          : fail(`3c. 弹窗账户行=${editBtns}，期望 ${expectRows}（多账户未全量渲染）`);
        const addBtns = await page.locator('[role="dialog"] button', { hasText: "新增" }).count();
        addBtns === 2
          ? ok("3d. 「新增」按钮常驻（微信/支付宝各 1，已有账户仍可加轮换池）")
          : fail(`3d. 「新增」按钮=${addBtns}，期望 2（已有账户时新增入口丢失）`);
      } finally {
        const del = await page.evaluate(async (id) => (await fetch(`/api/merchant-accounts?id=${id}`, { method: "DELETE" })).json(), created.data.id);
        del?.success ? note("3c. 临时账户已清理") : fail(`3c. 临时账户清理失败！id=${created.data.id}，请手动删除`);
      }
    }
  }

  // ===== 4. 底层 API 不受影响 =====
  const apiRes = await page.evaluate(async () => {
    const r = await fetch("/api/merchant-accounts");
    const j = await r.json();
    return { status: r.status, success: j.success, count: Array.isArray(j.data) ? j.data.length : -1 };
  });
  apiRes.status === 200 && apiRes.success
    ? ok(`4. GET /api/merchant-accounts 仍正常（200，${apiRes.count} 条）`)
    : fail(`4. API 异常: ${JSON.stringify(apiRes)}`);

  await browser.close();
  console.log(`\n===== 结果: ${pass} 通过 / ${failed} 失败 =====`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
