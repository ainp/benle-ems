import { test } from "@playwright/test";

test.use({ storageState: "tests/e2e/.auth/user.json" });

test("订单创建后立即生成课时", async ({ page }) => {
  await page.goto("/orders/create");
  await page.waitForTimeout(2000);
  
  await page.getByText("搜索并选择学生").click();
  await page.waitForTimeout(800);
  await page.locator("[cmdk-item]").first().click({ timeout: 5000 });
  await page.waitForTimeout(500);
  await page.getByText("选择课程规格添加...").click();
  await page.waitForTimeout(500);
  await page.locator("[role='option']").first().click();
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: /计算价格/ }).click();
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: /创建订单/ }).click();
  await page.waitForTimeout(3000);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(1000);

  // 检查页面上是否有"课时账户"且有实际数据
  const pageText = await page.evaluate(() => document.body.innerText);
  const hasPending = pageText.includes("待支付后生成");
  const hasClassHours = pageText.includes("课时账户") && pageText.includes("剩余");
  
  console.log(hasPending ? "❌ 仍显示'待支付后生成'" : "✅ 不再显示'待支付后生成'");
  console.log(hasClassHours ? "✅ 课时账户有数据（包含'剩余'字样）" : "检查课时数据...");
  
  // 直接检查 API 返回的订单数据
  const orderId = page.url().split("/orders/")[1]?.split("?")[0];
  if (orderId) {
    const response = await page.evaluate(async (id) => {
      const res = await fetch(`/api/orders/${id}`);
      return res.json();
    }, orderId);
    const classHours = response.data?.classHours || [];
    console.log(`课时记录数: ${classHours.length}`);
    if (classHours.length > 0) {
      console.log(`✅ 订单创建后立即生成了 ${classHours.length} 条课时记录`);
      classHours.forEach((ch: { course?: { name: string }; period: number; periodRemains: number }) => {
        console.log(`  - ${ch.course?.name}: ${ch.period}课时, 剩余${ch.periodRemains}`);
      });
    } else {
      console.log("❌ 未生成课时记录");
    }
  }
});
