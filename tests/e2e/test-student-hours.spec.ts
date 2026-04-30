import { test, expect } from "@playwright/test";

test.use({ storageState: "tests/e2e/.auth/user.json" });

test("学生列表 - 课时余额显示节数", async ({ page }) => {
  await page.goto("/students");
  await page.waitForSelector("table tbody tr", { timeout: 10000 });
  
  // 检查表头有"课时余额"
  await expect(page.getByRole("columnheader", { name: "课时余额" })).toBeVisible();
  
  // 检查第一行显示"节"而非"条"
  const firstRowBadge = page.locator("table tbody tr").first().locator("text=节");
  await expect(firstRowBadge).toBeVisible();
  
  // 确认没有"条"
  const wrongUnit = page.locator("table tbody tr").first().locator("text=条");
  await expect(wrongUnit).toHaveCount(0);
  
  console.log("✅ 课时余额显示正确（单位：节）");
});
