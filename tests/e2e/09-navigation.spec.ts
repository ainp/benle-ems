import { test, expect } from "@playwright/test";

test.describe("侧边栏导航", () => {
  // 10 个页面顺序加载，通过 tunnel 时需更长 timeout
  test("所有主要导航链接可访问", async ({ page }, testInfo) => {
    testInfo.setTimeout(120_000);
    const routes = [
      { path: "/marketing", title: "线索管理" },
      { path: "/students", title: "学生管理" },
      { path: "/orders", title: "订单管理" },
      { path: "/class-hours", title: "课时管理" },
      { path: "/classes", title: "班级排课" },
      { path: "/finance", title: "财务管理" },
      { path: "/promotions", title: "优惠管理" },
      { path: "/reports", title: "数据报表" },
      { path: "/settings", title: "系统设置" },
    ];

    for (const route of routes) {
      await page.goto(route.path);
      // 每个页面应至少有其标题可见
      // dev 模式通过 tunnel 首次编译页面较慢，加长超时
      await expect(page.getByRole("heading", { name: route.title })).toBeVisible({ timeout: 15_000 });
    }
  });

  test("Dashboard 布局包含侧边栏和顶栏", async ({ page }) => {
    await page.goto("/marketing");

    // 侧边栏应包含导航链接
    await expect(page.getByRole("link", { name: /线索/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /学生/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /订单/ })).toBeVisible();
  });
});
