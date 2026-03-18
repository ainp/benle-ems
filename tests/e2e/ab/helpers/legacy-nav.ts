/**
 * 旧系统导航辅助
 * 通过侧边栏菜单导航到指定页面（比 hash 路由 URL 更可靠）
 * lessons.md #12: URL猜测不可靠，但 #9 说 goto 比菜单导航可靠——取折中方案
 */
import { Page } from "@playwright/test";
import { LEGACY_URL } from "./legacy-auth";
import { EL_MENU_ITEM, EL_SUBMENU } from "./legacy-selectors";

/**
 * 等待旧系统 SPA 完成初始加载
 */
export async function waitForLegacyApp(page: Page): Promise<void> {
  // 等待侧边栏菜单出现，说明 SPA 已完全加载
  await page
    .locator(".el-menu, .sidebar-container, [class*=sidebar]")
    .first()
    .waitFor({ state: "visible", timeout: 15_000 })
    .catch(() => {
      // 即使菜单找不到也不阻断，可能页面结构不同
    });
}

/**
 * 通过点击侧边栏菜单导航到目标页面
 * @param page 旧系统页面
 * @param menuPath 菜单路径，如 ["销售管理", "线索管理"] 或 ["学生管理"]
 */
export async function navigateViaMenu(
  page: Page,
  menuPath: string[]
): Promise<boolean> {
  try {
    for (let i = 0; i < menuPath.length; i++) {
      const menuText = menuPath[i];
      const isLast = i === menuPath.length - 1;

      if (isLast) {
        // 最后一级：点击菜单项
        const menuItem = page
          .locator(`${EL_MENU_ITEM}, ${EL_SUBMENU} .el-sub-menu__title, a`)
          .filter({ hasText: menuText });
        if (
          await menuItem.first().isVisible({ timeout: 3000 }).catch(() => false)
        ) {
          await menuItem.first().click();
          await page.waitForTimeout(1500);
          return true;
        }
      } else {
        // 中间级：展开子菜单
        const submenu = page
          .locator(EL_SUBMENU)
          .filter({ hasText: menuText });
        if (
          await submenu.first().isVisible({ timeout: 3000 }).catch(() => false)
        ) {
          await submenu.first().click();
          await page.waitForTimeout(500);
        }
      }
    }
  } catch {
    // 菜单导航失败，不阻断
  }
  return false;
}

/**
 * 导航到旧系统页面：先尝试 URL，再回退菜单导航
 * @param page 旧系统页面
 * @param hashRoute hash 路由（如 /student/leads）
 * @param menuPath 菜单路径备选
 * @param verifySelector 验证导航成功的选择器
 */
export async function navigateToLegacyPage(
  page: Page,
  hashRoute: string,
  menuPath: string[],
  verifySelector?: string
): Promise<void> {
  // 方式1：直接 URL 导航
  await page.goto(`${LEGACY_URL}/#${hashRoute}`, {
    waitUntil: "networkidle",
    timeout: 15_000,
  });

  // 检查导航是否成功
  if (verifySelector) {
    const found = await page
      .locator(verifySelector)
      .first()
      .isVisible({ timeout: 5000 })
      .catch(() => false);

    if (!found) {
      // 方式2：回退到菜单导航
      console.warn(
        `URL 导航到 ${hashRoute} 未找到目标元素，尝试菜单导航: ${menuPath.join(" > ")}`
      );
      await page.goto(LEGACY_URL, { waitUntil: "networkidle" });
      await waitForLegacyApp(page);
      await navigateViaMenu(page, menuPath);
    }
  }
}
