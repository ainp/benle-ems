import { test, expect } from "@playwright/test";

test.describe("登录流程", () => {
  test.use({ storageState: { cookies: [], origins: [] } }); // 清除认证状态

  test("显示登录页面", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByText("教务管理系统")).toBeVisible();
    await expect(page.getByText("本乐戏剧教育 EMS")).toBeVisible();
    await expect(page.getByLabel("用户名")).toBeVisible();
    await expect(page.getByLabel("密码")).toBeVisible();
    await expect(page.getByRole("button", { name: "登录" })).toBeVisible();
  });

  test("错误凭证显示错误提示", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("用户名").fill("wrong_user");
    await page.getByLabel("密码").fill("wrong_password");
    await page.getByRole("button", { name: "登录" }).click();

    await expect(page.getByText("用户名或密码错误")).toBeVisible({ timeout: 10_000 });
  });

  test("正确凭证登录成功并跳转", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("用户名").fill("admin");
    await page.getByLabel("密码").fill("abc123");
    await page.getByRole("button", { name: "登录" }).click();

    // 登录按钮应显示 loading 状态
    await expect(page.getByRole("button", { name: "登录中..." })).toBeVisible();

    // 应跳转到 /marketing
    await expect(page).toHaveURL(/\/marketing/, { timeout: 15_000 });
  });
});
