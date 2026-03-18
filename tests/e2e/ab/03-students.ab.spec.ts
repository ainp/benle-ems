/**
 * A/B 对比测试 — 学生管理
 * 对比新旧系统的学生列表和详情页
 */
import { test, expect, BrowserContext, Page } from "@playwright/test";
import path from "path";
import { LEGACY_URL } from "./helpers/legacy-auth";
import { takeComparisonScreenshot } from "./helpers/screenshot";
import { navigateToLegacyPage } from "./helpers/legacy-nav";
import {
  EL_TABLE,
  EL_TABLE_ROW,
  EL_SELECT,
  EL_SELECT_ITEM,
} from "./helpers/legacy-selectors";

const legacyAuthFile = path.join(__dirname, "..", ".auth", "legacy-user.json");

let oldContext: BrowserContext;
let newContext: BrowserContext;
let oldPage: Page;
let newPage: Page;

test.beforeAll(async ({ browser }) => {
  oldContext = await browser.newContext({ storageState: legacyAuthFile });
  oldPage = await oldContext.newPage();

  const newAuthFile = path.join(__dirname, "..", ".auth", "user.json");
  newContext = await browser.newContext({ storageState: newAuthFile });
  newPage = await newContext.newPage();
});

test.afterAll(async () => {
  await oldContext?.close();
  await newContext?.close();
});

/**
 * 旧系统：选择校区并搜索以触发列表加载
 */
async function selectCampusAndSearch(page: Page): Promise<void> {
  const campusSelect = page.locator(EL_SELECT).first();
  if (await campusSelect.isVisible({ timeout: 5000 }).catch(() => false)) {
    await campusSelect.click();
    await page.waitForTimeout(500);
    const dongguanOption = page
      .locator(EL_SELECT_ITEM)
      .filter({ hasText: "东莞" });
    if (await dongguanOption.isVisible({ timeout: 3000 }).catch(() => false)) {
      await dongguanOption.click();
    } else {
      const firstOption = page.locator(EL_SELECT_ITEM).first();
      if (await firstOption.isVisible({ timeout: 2000 }).catch(() => false)) {
        await firstOption.click();
      }
    }
    await page.waitForTimeout(300);
    const searchBtn = page.locator("button").filter({ hasText: "搜索" });
    if (await searchBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
      await searchBtn.click();
      await page.waitForTimeout(2000);
    }
  }
}

test.describe("学生管理对比", () => {
  test("学生列表页对比", async () => {
    // 旧系统导航（尝试多种路由 + 菜单导航）
    await navigateToLegacyPage(
      oldPage,
      "/student/info",
      ["学生管理"],
      EL_TABLE
    );

    // 新系统
    await newPage.goto("/students", { waitUntil: "networkidle" });

    // 旧系统：选校区触发数据加载
    await selectCampusAndSearch(oldPage);

    // 截图对比
    await takeComparisonScreenshot(oldPage, newPage, "students", "list");

    // 旧系统验证（软断言）
    const oldHasTable = await oldPage
      .locator(EL_TABLE)
      .first()
      .isVisible({ timeout: 5000 })
      .catch(() => false);
    if (!oldHasTable) {
      console.warn("⚠️ 旧系统学生列表页未找到 .el-table，可能路由不正确");
    }

    // 新系统验证（硬断言）
    await expect(
      newPage.getByRole("heading", { name: "学生管理" })
    ).toBeVisible();
  });

  test("学生详情页对比", async () => {
    // 旧系统导航到学生列表
    await navigateToLegacyPage(
      oldPage,
      "/student/info",
      ["学生管理"],
      EL_TABLE
    );

    // 选校区触发加载
    await selectCampusAndSearch(oldPage);

    // 旧系统：点击第一行学生查看详情
    const firstRow = oldPage.locator(EL_TABLE_ROW).first();
    const hasRows = await firstRow
      .isVisible({ timeout: 5000 })
      .catch(() => false);

    if (hasRows) {
      const viewBtn = firstRow
        .locator("button")
        .filter({ hasText: /查看|详情/ });
      if (await viewBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
        await viewBtn.click();
        await oldPage.waitForTimeout(2000);
      }
    }

    // 新系统导航到学生列表 → 点击查看
    await newPage.goto("/students", { waitUntil: "networkidle" });
    const newViewBtn = newPage
      .getByRole("link", { name: /查看|详情/ })
      .first();
    if (await newViewBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
      await newViewBtn.click();
      await newPage.waitForLoadState("networkidle");
    }

    // 截图对比
    await takeComparisonScreenshot(oldPage, newPage, "students", "detail");
  });
});
