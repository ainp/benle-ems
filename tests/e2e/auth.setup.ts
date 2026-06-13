import { test as setup, expect } from "@playwright/test";
import path from "path";

const authFile = path.join(__dirname, ".auth/user.json");

// 凭据单一来源：.env.test.local 的 ADMIN_PASS（由 playwright.config 加载进 process.env）。
// 与 scripts/lib/test-creds.mjs 的 adminPass() 同源，绝不硬编码明文密码。
// 用户名非密钥，默认 admin，可用 ADMIN_USER 覆盖。
const ADMIN_USER = process.env.ADMIN_USER || "admin";
const ADMIN_PASS = process.env.ADMIN_PASS;

setup("登录并保存认证状态", async ({ page }) => {
  if (!ADMIN_PASS) {
    throw new Error(
      "缺少 ADMIN_PASS：请在项目根 gitignored .env.test.local 配置 ADMIN_PASS=...（模板见 .env.test.local.example）。绝不硬编码明文密码。"
    );
  }

  await page.goto("/login");

  // 确认登录页面加载
  await expect(page.getByText("教务管理系统")).toBeVisible();

  // 填写登录表单（凭据从 env 读取）
  await page.getByLabel("用户名").fill(ADMIN_USER);
  await page.getByLabel("密码").fill(ADMIN_PASS);
  await page.getByRole("button", { name: "登录" }).click();

  // 登录成功后离开 /login（首页会再按角色重定向到 /home/{role}，故只判定"已离开登录页"）
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 15_000 });

  // 保存认证状态供后续测试使用
  await page.context().storageState({ path: authFile });
});
