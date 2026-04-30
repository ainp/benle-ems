import { test, expect } from "@playwright/test";

test.use({ storageState: "tests/e2e/.auth/user.json" });

test("添加学生到班级 - 显示剩余课时", async ({ page }) => {
  await page.goto("/classes");
  await page.waitForSelector("table tbody tr", { timeout: 10000 });
  
  // 点击第一个班级的查看按钮（Eye 图标）
  await page.locator("table tbody tr").first().locator("button").first().click();
  await page.waitForURL(/\/classes\//, { timeout: 10000 });
  
  // 切换到学生列表 Tab
  await page.getByRole("tab", { name: /学生列表/ }).click();
  await page.waitForTimeout(1000);
  
  // 点击添加学生
  await page.getByRole("button", { name: "添加学生" }).click();
  await page.waitForTimeout(1500);
  
  // 确认弹窗打开
  await expect(page.getByText("添加学生到班级")).toBeVisible();
  
  // 检查是否有"课时"字样
  const hourTexts = page.locator("text=课时");
  const count = await hourTexts.count();
  console.log(`✅ 找到 ${count} 个显示课时的元素`);
  expect(count).toBeGreaterThan(0);
});
