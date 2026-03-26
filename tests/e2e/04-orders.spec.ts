import { test, expect } from "@playwright/test";

test.describe("订单管理", () => {
  test("订单列表页面加载", async ({ page }) => {
    await page.goto("/orders");
    await expect(page.getByRole("heading", { name: "订单管理" })).toBeVisible();
    await expect(page.getByText("管理订单、合同和报名记录")).toBeVisible();
    await expect(page.getByRole("button", { name: "新建订单" })).toBeVisible();
  });

  test("订单状态筛选器存在", async ({ page }) => {
    await page.goto("/orders");
    await expect(page.getByPlaceholder("搜索订单号/学生名...")).toBeVisible();
  });

  test("点击新建订单跳转到创建页", async ({ page }) => {
    await page.goto("/orders");
    await page.getByRole("button", { name: "新建订单" }).click();
    await expect(page).toHaveURL(/\/orders\/create/, { timeout: 5000 });
  });

  test("订单创建页面元素齐全", async ({ page }) => {
    await page.goto("/orders/create");
    await expect(page.getByRole("heading", { name: "新建订单" })).toBeVisible();

    // 基础信息卡片
    await expect(page.getByText("基础信息")).toBeVisible();

    // 课程项目卡片
    await expect(page.getByText("课程项目")).toBeVisible();

    // 优惠政策卡片
    const policyCard = page.getByText("优惠政策").first();
    await policyCard.scrollIntoViewIfNeeded();
    await expect(policyCard).toBeVisible();

    // 价格摘要
    await expect(page.getByText("价格摘要")).toBeVisible();
  });
});
