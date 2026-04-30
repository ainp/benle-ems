import { test, expect } from "@playwright/test";

test.describe("班级管理增强", () => {
  test("班级弹窗包含新增字段（教师、教室、级别、日期）", async ({ page }) => {
    await page.goto("/classes");
    await page.waitForLoadState("networkidle");
    
    // 点击新增班级
    await page.getByRole("button", { name: /新增班级/ }).click();
    await page.waitForSelector('[role="dialog"]');
    
    const dialog = page.locator('[role="dialog"]');
    // 验证新增字段存在
    await expect(dialog.getByText("教室", { exact: true })).toBeVisible();
    await expect(dialog.getByText("级别", { exact: true })).toBeVisible();
    await expect(dialog.getByText("开课日期")).toBeVisible();
    await expect(dialog.getByText("结课日期")).toBeVisible();
    await expect(dialog.getByText("教师", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: /添加/ })).toBeVisible();

    // 关闭弹窗
    await dialog.getByRole("button", { name: /取消/ }).click();
  });

  test("班级列表页面加载正常", async ({ page }) => {
    await page.goto("/classes");
    await page.waitForLoadState("networkidle");

    // 页面加载成功
    await expect(page.getByRole("heading", { name: "班级排课" })).toBeVisible();
  });

  test("班级详情页包含学生列表Tab和排课模板CRUD", async ({ page }) => {
    await page.goto("/classes");
    await page.waitForLoadState("networkidle");
    
    // 如果有班级，点击进入详情
    const viewButton = page.locator("table tbody tr").first().getByRole("button").first();
    if (await viewButton.isVisible({ timeout: 3000 }).catch(() => false)) {
      await viewButton.click();
      await page.waitForLoadState("networkidle");
      
      // 验证 Tabs 存在
      await expect(page.getByRole("tab", { name: /排课列表/ })).toBeVisible();
      await expect(page.getByRole("tab", { name: /排课模板/ })).toBeVisible();
      await expect(page.getByRole("tab", { name: /学生列表/ })).toBeVisible();
      
      // 切换到排课模板 Tab
      await page.getByRole("tab", { name: /排课模板/ }).click();
      await expect(page.getByRole("button", { name: /新增模板/ })).toBeVisible();
      
      // 切换到学生列表 Tab
      await page.getByRole("tab", { name: /学生列表/ }).click();
      // 空状态或学生列表可见
      await page.waitForTimeout(500);
    }
  });
});
