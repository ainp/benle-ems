import { test, expect } from "@playwright/test";

test.describe("财务管理", () => {
  test("页面加载并显示 Tab", async ({ page }) => {
    await page.goto("/finance");
    await expect(page.getByRole("heading", { name: "财务管理" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "支付管理" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "监管核对" })).toBeVisible();
  });

  test("切换到监管核对 Tab", async ({ page }) => {
    await page.goto("/finance");
    await page.getByRole("tab", { name: "监管核对" }).click();
    // 监管核对页面应有状态筛选
    await page.waitForTimeout(1000);
  });
});
