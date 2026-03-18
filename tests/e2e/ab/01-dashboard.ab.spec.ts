/**
 * A/B 对比测试 — 首页（Dashboard）
 * 对比新旧系统登录后的首页展示
 */
import { test, expect, BrowserContext, Page } from "@playwright/test";
import path from "path";
import { LEGACY_URL } from "./helpers/legacy-auth";
import { takeComparisonScreenshot } from "./helpers/screenshot";
import { EL_MENU } from "./helpers/legacy-selectors";

const legacyAuthFile = path.join(__dirname, "..", ".auth", "legacy-user.json");

let oldContext: BrowserContext;
let newContext: BrowserContext;
let oldPage: Page;
let newPage: Page;

test.beforeAll(async ({ browser }) => {
  // 旧系统 context（使用保存的认证状态）
  oldContext = await browser.newContext({ storageState: legacyAuthFile });
  oldPage = await oldContext.newPage();

  // 新系统 context（使用新系统的认证状态）
  const newAuthFile = path.join(__dirname, "..", ".auth", "user.json");
  newContext = await browser.newContext({ storageState: newAuthFile });
  newPage = await newContext.newPage();
});

test.afterAll(async () => {
  await oldContext?.close();
  await newContext?.close();
});

test.describe("首页对比", () => {
  test("登录后首页截图对比", async () => {
    // 并行导航到两个系统的首页
    await Promise.all([
      oldPage.goto(LEGACY_URL, { waitUntil: "networkidle" }),
      newPage.goto("/marketing", { waitUntil: "networkidle" }),
    ]);

    // 截图对比
    await takeComparisonScreenshot(oldPage, newPage, "dashboard", "homepage");

    // 逻辑功能验证：旧系统有侧边菜单
    await expect(oldPage.locator(EL_MENU).first()).toBeVisible();

    // 逻辑功能验证：新系统有线索管理标题（默认首页）
    await expect(
      newPage.getByRole("heading", { name: "线索管理" })
    ).toBeVisible();
  });
});
