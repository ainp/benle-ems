/**
 * A/B 对比测试 — 线索管理
 * 对比新旧系统的线索列表、新增表单、新增操作
 */
import { test, expect, BrowserContext, Page } from "@playwright/test";
import path from "path";
import { LEGACY_URL } from "./helpers/legacy-auth";
import { takeComparisonScreenshot } from "./helpers/screenshot";
import { navigateToLegacyPage } from "./helpers/legacy-nav";
import {
  EL_TABLE,
  EL_DIALOG,
  EL_INPUT,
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
 * 旧系统：选择校区并搜索以触发列表加载（lessons.md #6）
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

test.describe("线索管理对比", () => {
  test("线索列表页对比", async () => {
    // 旧系统：尝试多种路由 + 菜单导航
    await navigateToLegacyPage(
      oldPage,
      "/student/leads",
      ["销售管理", "线索管理"],
      EL_TABLE
    );

    // 新系统
    await newPage.goto("/marketing", { waitUntil: "networkidle" });

    // 旧系统：选校区触发数据加载
    await selectCampusAndSearch(oldPage);

    // 截图对比
    await takeComparisonScreenshot(oldPage, newPage, "leads", "list");

    // 旧系统验证（软断言 — 不阻断测试，只记录）
    const oldHasTable = await oldPage
      .locator(EL_TABLE)
      .first()
      .isVisible({ timeout: 5000 })
      .catch(() => false);
    if (!oldHasTable) {
      console.warn("⚠️ 旧系统线索列表页未找到 .el-table，可能路由不正确");
    }

    // 新系统验证（硬断言）
    await expect(
      newPage.getByRole("heading", { name: "线索管理" })
    ).toBeVisible();
  });

  test("新增线索表单对比", async () => {
    // 导航
    await navigateToLegacyPage(
      oldPage,
      "/student/leads",
      ["销售管理", "线索管理"]
    );
    await newPage.goto("/marketing", { waitUntil: "networkidle" });

    // 旧系统：点击新增按钮打开弹窗
    const oldAddBtn = oldPage
      .locator("button")
      .filter({ hasText: /新增|新建|添加/ });
    if (await oldAddBtn.first().isVisible({ timeout: 5000 }).catch(() => false)) {
      await oldAddBtn.first().click();
      await oldPage.waitForTimeout(1000);
    }

    // 新系统：点击新增线索按钮
    await newPage.getByRole("button", { name: "新增线索" }).click();
    await expect(
      newPage.getByRole("heading", { name: "新增线索" })
    ).toBeVisible();

    // 截图对比
    await takeComparisonScreenshot(oldPage, newPage, "leads", "create-form");

    // 旧系统验证（软断言）
    const oldDialog = oldPage.locator(EL_DIALOG);
    if (await oldDialog.isVisible({ timeout: 3000 }).catch(() => false)) {
      await expect(oldPage.locator(EL_INPUT).first()).toBeVisible();
    } else {
      console.warn("⚠️ 旧系统未弹出新增线索对话框");
    }

    // 新系统验证
    await expect(newPage.getByPlaceholder("请输入学生姓名")).toBeVisible();
    await expect(newPage.getByPlaceholder("请输入手机号")).toBeVisible();

    // 关闭弹窗（清理状态）
    await oldPage.keyboard.press("Escape");
    await oldPage.waitForTimeout(500);
    const newDialog = newPage.getByRole("dialog");
    if (await newDialog.isVisible({ timeout: 1000 }).catch(() => false)) {
      await newPage.getByRole("button", { name: "关闭" }).click().catch(() =>
        newPage.keyboard.press("Escape")
      );
    }
  });

  test("新增线索操作对比", async () => {
    const testName = `AB测试_${Date.now()}`;

    // 导航
    await navigateToLegacyPage(
      oldPage,
      "/student/leads",
      ["销售管理", "线索管理"]
    );
    await newPage.goto("/marketing", { waitUntil: "networkidle" });

    // === 新系统：新增线索 ===
    await newPage.getByRole("button", { name: "新增线索" }).click();
    await expect(
      newPage.getByRole("heading", { name: "新增线索" })
    ).toBeVisible();

    await newPage.getByPlaceholder("请输入学生姓名").fill(testName);
    await newPage.getByPlaceholder("请输入手机号").fill("13800139999");
    await newPage.getByPlaceholder("线索备注").fill("A/B 对比测试自动创建");

    const newResponsePromise = newPage.waitForResponse(
      (resp) =>
        resp.url().includes("/api/leads") && resp.request().method() === "POST"
    );
    await newPage.getByRole("button", { name: "保存" }).click();
    const newResponse = await newResponsePromise;

    // 验证新系统创建成功
    expect(newResponse.status()).toBe(200);
    const newBody = await newResponse.json();
    expect(newBody.success).toBe(true);

    // 关闭可能残留的对话框
    const dialog = newPage.getByRole("dialog");
    if (await dialog.isVisible({ timeout: 2000 }).catch(() => false)) {
      await newPage.getByRole("button", { name: "关闭" }).click().catch(() =>
        newPage.keyboard.press("Escape")
      );
      await newPage.waitForTimeout(500);
    }

    // 截图对比（新增后状态）
    await takeComparisonScreenshot(oldPage, newPage, "leads", "after-create");
  });
});
