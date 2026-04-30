// Playwright 验证：登录后访问学生详情页，验证课时汇总卡显示
import { chromium } from "playwright";

const BASE = "https://ems-dev-claude.ben-le.net";
const STUDENT_ID = "cmns5tpb3002nkz0117akdqjn"; // 斗门测试学生5

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext();
  const page = await ctx.newPage();

  console.log("[step] 登录...");
  await page.goto(`${BASE}/login`);
  await page.fill('input[type="text"], input[name="username"], input#username', "admin");
  await page.fill('input[type="password"]', "abc123");
  await page.click('button[type="submit"]');
  await page.waitForURL(/dashboard|\/$/, { timeout: 10000 }).catch(() => {});
  console.log("  ✓ 登录完成, URL:", page.url());

  console.log("[step] 访问学生详情...");
  await page.goto(`${BASE}/students/${STUDENT_ID}`);
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});

  console.log("[step] 切到课时余额 Tab...");
  const tab = page.getByRole("tab", { name: /课时/ }).first();
  if (await tab.count()) await tab.click();
  await page.waitForTimeout(1000);

  const summaryCard = page.getByText("课程总余额汇总");
  const visible = await summaryCard.isVisible().catch(() => false);
  console.log("  汇总卡可见:", visible);

  const summaryText = visible ? await page.locator("text=课程总余额汇总").locator("..").locator("..").innerText().catch(() => "") : "";
  console.log("  汇总内容(截取前500字):");
  console.log("  " + summaryText.slice(0, 500).replace(/\n/g, "\n  "));

  console.log("[step] 访问数据报表...");
  await page.goto(`${BASE}/reports`);
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(1500);

  const revCard = page.getByText("收入构成（会计口径）");
  const revVisible = await revCard.isVisible().catch(() => false);
  console.log("  收入构成卡可见:", revVisible);
  if (revVisible) {
    const cardText = await page.locator("text=收入构成（会计口径）").locator("..").innerText().catch(() => "");
    console.log("  " + cardText.slice(0, 600).replace(/\n/g, "\n  "));
  }

  await browser.close();
  console.log("[done]");
})().catch((e) => {
  console.error("VERIFY FAILED:", e);
  process.exit(1);
});
