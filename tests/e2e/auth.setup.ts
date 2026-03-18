import { test as setup, expect } from "@playwright/test";
import path from "path";

const authFile = path.join(__dirname, ".auth/user.json");

setup("登录并保存认证状态", async ({ page }) => {
  await page.goto("/login");

  // 确认登录页面加载
  await expect(page.getByText("教务管理系统")).toBeVisible();

  // 填写登录表单
  await page.getByLabel("用户名").fill("admin");
  await page.getByLabel("密码").fill("abc123");
  await page.getByRole("button", { name: "登录" }).click();

  // 等待跳转到 /marketing（登录成功后的默认页）
  await expect(page).toHaveURL(/\/marketing/, { timeout: 15_000 });

  // 保存认证状态供后续测试使用
  await page.context().storageState({ path: authFile });
});
