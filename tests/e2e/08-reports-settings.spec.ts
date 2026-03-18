import { test, expect } from "@playwright/test";

test.describe("报表与设置", () => {
  test("报表页面加载", async ({ page }) => {
    await page.goto("/reports");
    await expect(page.getByRole("heading", { name: "数据报表" })).toBeVisible();
  });

  test("设置页面加载并显示 Tab", async ({ page }) => {
    await page.goto("/settings");
    await expect(page.getByRole("heading", { name: "系统设置" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "校区管理" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "用户管理" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "角色管理" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "字典管理" })).toBeVisible();
  });

  test("切换设置 Tab", async ({ page }) => {
    await page.goto("/settings");

    // 用户管理
    await page.getByRole("tab", { name: "用户管理" }).click();
    await page.waitForTimeout(500);

    // 角色管理
    await page.getByRole("tab", { name: "角色管理" }).click();
    await page.waitForTimeout(500);

    // 字典管理
    await page.getByRole("tab", { name: "字典管理" }).click();
    await page.waitForTimeout(500);
  });
});
