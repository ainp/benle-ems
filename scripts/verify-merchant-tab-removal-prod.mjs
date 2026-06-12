/**
 * prod 验证：系统设置「收款账户」Tab 下线（入口收编到校区管理行内弹窗）
 * 只读验证（不在 prod 创建/删除任何数据）：
 *   1. /settings TabsList 不再渲染「收款账户」tab，其余 tab 完好
 *   2. 旧深链 /settings?tab=merchant-accounts 兜底回默认 tab，内容区非空
 *   3. 校区行「收款账户」弹窗打开，已有账户行带 编辑/启停/删除 + 双渠道「新增」常驻
 *   4. GET /api/merchant-accounts 仍 200（底层不动）
 *
 * 跑法：ADMIN_PASS=... npx tsx scripts/verify-merchant-tab-removal-prod.mjs（或 .env.test.local 配 ADMIN_PASS）
 */
import { chromium } from "playwright";
import { loginAs } from "./lib/playwright-login.mjs";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";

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
  await page.waitForSelector('[role="tablist"]', { timeout: 20000 });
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
  await page.waitForSelector('[role="tablist"]', { timeout: 20000 });
  await page.waitForTimeout(800);
  const activeTab = await page.$eval('[role="tab"][data-state="active"]', (e) => e.textContent?.trim()).catch(() => null);
  const activePanelText = await page.$eval('[role="tabpanel"][data-state="active"]', (e) => (e.textContent ?? "").trim()).catch(() => "");
  activeTab && activeTab !== "收款账户"
    ? ok(`2. 旧深链 ?tab=merchant-accounts 兜底到「${activeTab}」`)
    : fail(`2. 旧深链兜底失败 activeTab=${activeTab}`);
  activePanelText.length > 0
    ? ok("2b. 兜底后内容区非空")
    : fail("2b. 兜底后内容区为空白");

  // ===== 3. 校区行弹窗：账户行三操作 + 新增常驻 =====
  await page.goto(`${BASE}/settings?tab=campuses`);
  await page.waitForSelector("table tbody tr", { timeout: 20000 });
  let row = page.locator("tbody tr", { hasText: "印象城旗舰校区" }).first();
  if ((await row.count()) === 0) row = page.locator("tbody tr").first();
  const rowName = (await row.locator("td").first().textContent())?.trim();
  await row.getByText("收款账户", { exact: true }).click();
  await page.waitForSelector('[role="dialog"]', { timeout: 10000 });
  const dialogTitle = await page.$eval('[role="dialog"] h2', (e) => e.textContent?.trim()).catch(() => "");
  dialogTitle?.includes("收款账户")
    ? ok(`3. 校区行「收款账户」弹窗正常打开（${rowName} → ${dialogTitle}）`)
    : fail(`3. 弹窗标题异常: ${dialogTitle}`);
  await page.waitForTimeout(1500); // 等账户加载
  const editBtns = await page.locator('[role="dialog"] button', { hasText: "编辑" }).count();
  const delBtns = await page.locator('[role="dialog"] button', { hasText: "删除" }).count();
  const addBtns = await page.locator('[role="dialog"] button', { hasText: "新增" }).count();
  editBtns > 0 && delBtns === editBtns
    ? ok(`3b. 账户行带 编辑/删除（各 ${editBtns} 个，一一对应）`)
    : fail(`3b. 账户行操作异常：编辑=${editBtns} 删除=${delBtns}`);
  addBtns === 2
    ? ok("3c. 「新增」按钮常驻（微信/支付宝各 1）")
    : fail(`3c. 「新增」按钮=${addBtns}，期望 2`);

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
