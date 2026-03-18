import { test, expect } from "@playwright/test";

test.describe("课时管理", () => {
  test("页面加载并显示标题", async ({ page }) => {
    await page.goto("/class-hours");
    await expect(page.getByRole("heading", { name: "课时管理" })).toBeVisible();
    await expect(page.getByText("课时余额、调整和变更日志")).toBeVisible();
  });

  test("搜索筛选器存在", async ({ page }) => {
    await page.goto("/class-hours");
    await expect(page.getByPlaceholder("按学生 ID 筛选...")).toBeVisible();
  });
});
