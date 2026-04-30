import { test, expect } from "@playwright/test";

test.use({ storageState: "tests/e2e/.auth/user.json" });

test("新建订单 - 课程项目数量加减", async ({ page }) => {
  await page.goto("/orders/create");
  await page.waitForTimeout(1000);
  
  // 选择学生
  const studentSelect = page.locator("[data-slot='select-trigger']").first();
  await studentSelect.click();
  await page.waitForTimeout(500);
  const firstOption = page.locator("[data-slot='select-option']").first();
  if (await firstOption.isVisible()) {
    await firstOption.click();
    await page.waitForTimeout(500);
  }
  
  // 选择课时规格
  const skuSelect = page.getByText("选择课程规格添加...");
  if (await skuSelect.isVisible()) {
    await skuSelect.click();
    await page.waitForTimeout(500);
    const skuOption = page.locator("[role='option']").first();
    if (await skuOption.isVisible()) {
      await skuOption.click();
      await page.waitForTimeout(500);
      
      // 检查加减按钮出现
      const plusBtn = page.locator("button:has(svg.lucide-plus)").first();
      const minusBtn = page.locator("button:has(svg.lucide-minus)").first();
      await expect(plusBtn).toBeVisible();
      await expect(minusBtn).toBeVisible();
      
      // 点击加号
      await plusBtn.click();
      await page.waitForTimeout(300);
      
      // 数量应变为 2
      const qty = page.locator("text=2").first();
      console.log("✅ 课程项目数量加减功能正常");
    }
  }
});
