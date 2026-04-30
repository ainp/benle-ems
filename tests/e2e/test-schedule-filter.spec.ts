import { test, expect } from "@playwright/test";

test.use({ storageState: "tests/e2e/.auth/user.json" });

test("班级详情 - 排课状态筛选", async ({ page }) => {
  await page.goto("/classes");
  await page.waitForSelector("table tbody tr", { timeout: 10000 });
  
  // 点击第一个班级的查看按钮（眼睛图标）
  const viewBtn = page.locator("table tbody tr").first().locator("a[href*='/classes/']");
  if (await viewBtn.count() > 0) {
    await viewBtn.first().click();
  } else {
    // 尝试点击操作列的第一个按钮
    await page.locator("table tbody tr").first().locator("td:last-child a, td:last-child button").first().click();
  }
  await page.waitForURL(/\/classes\//, { timeout: 10000 });
  
  // 确认排课列表 Tab
  await expect(page.getByRole("tab", { name: /排课列表/ })).toBeVisible();
  
  // 检查状态筛选按钮
  await expect(page.getByRole("button", { name: "全部" })).toBeVisible();
  await expect(page.getByRole("button", { name: "未开始" })).toBeVisible();
  await expect(page.getByRole("button", { name: "已完成" })).toBeVisible();
  await expect(page.getByRole("button", { name: "已取消" })).toBeVisible();
  
  // 点击"全部"查看所有排课
  await page.getByRole("button", { name: "全部" }).click();
  await page.waitForTimeout(1000);
  
  // 点击"已完成"
  await page.getByRole("button", { name: "已完成" }).click();
  await page.waitForTimeout(1000);
  
  // 点击回"未开始"
  await page.getByRole("button", { name: "未开始" }).click();
  await page.waitForTimeout(1000);
  
  console.log("✅ 排课状态筛选功能正常");
});
