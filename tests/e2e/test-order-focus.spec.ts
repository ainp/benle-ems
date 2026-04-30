import { test, expect } from "@playwright/test";

test.use({ storageState: "tests/e2e/.auth/user.json" });

test("焦点最终验证", async ({ page }) => {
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

  const bodyPE = await page.evaluate(() => document.body.style.pointerEvents);
  console.log("body pointer-events:", JSON.stringify(bodyPE));

  // elementFromPoint 测试
  const hitTest = await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button'))
      .filter(b => b.offsetWidth > 0 && !b.closest('.hidden'));
    const btnTexts = btns.map(b => b.textContent?.trim());
    
    // 找第一个可见按钮测试
    const testBtn = btns[0];
    if (!testBtn) return { error: "no visible buttons", btnTexts };
    const rect = testBtn.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.x + rect.width/2, rect.y + rect.height/2);
    const hitBtn = hit?.closest('button') === testBtn;
    return { btnText: testBtn.textContent?.trim(), hitBtn, hitTag: hit?.tagName, allBtns: btnTexts };
  });
  console.log("点击测试:", JSON.stringify(hitTest));

  // 直接用 JS 点击测试
  let confirmFired = false;
  page.on("dialog", async (d) => { confirmFired = true; await d.dismiss(); });
  
  await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('button'))
      .filter(b => b.offsetWidth > 0 && !b.closest('.hidden'))
      .find(b => b.textContent?.includes('取消订单'));
    if (btn) btn.click();
  });
  await page.waitForTimeout(500);
  console.log(confirmFired ? "✅ JS 直接点击取消订单生效" : "❌ JS 直接点击未生效");

  // Playwright native click
  const signBtn = page.getByRole("button", { name: "签署合同" }).first();
  try {
    await signBtn.click({ timeout: 3000 });
    console.log("✅ Playwright 签署合同第一次点击成功");
  } catch (e) {
    console.log("❌ Playwright 签署合同点击失败:", (e as Error).message.slice(0, 80));
  }
});
