/**
 * A/B 对比测试 — 旧系统登录 setup
 * 登录旧系统并保存认证状态到 .auth/legacy-user.json
 */
import { test as setup, expect } from "@playwright/test";
import path from "path";
import { loginLegacy, LEGACY_URL } from "./helpers/legacy-auth";
import { clearScreenshots } from "./helpers/screenshot";

const legacyAuthFile = path.join(__dirname, "..", ".auth", "legacy-user.json");

setup("旧系统登录并保存认证状态", async ({ browser }) => {
  // 清空上次运行的截图
  clearScreenshots();

  // 创建独立 context 用于旧系统
  const context = await browser.newContext();

  try {
    const page = await loginLegacy(context);

    // 验证登录成功：不再显示登录按钮，或者出现了任何后台元素
    // 使用多种选择器兜底，旧系统 Vue SPA 结构可能变化
    const loggedIn = await page
      .locator(".el-menu, .app-wrapper, .sidebar-container, .el-container, [class*=app]")
      .first()
      .isVisible({ timeout: 10_000 })
      .catch(() => false);

    // 如果上面的选择器都找不到，验证登录按钮已经消失
    if (!loggedIn) {
      const loginBtnVisible = await page
        .locator("button")
        .filter({ hasText: "登录" })
        .isVisible({ timeout: 2000 })
        .catch(() => false);

      if (loginBtnVisible) {
        throw new Error("旧系统登录失败：仍停留在登录页面");
      }
    }

    // 保存认证状态
    await context.storageState({ path: legacyAuthFile });
    console.log(`旧系统认证状态已保存: ${legacyAuthFile}`);
  } finally {
    await context.close();
  }
});
