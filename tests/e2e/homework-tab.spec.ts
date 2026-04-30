import { test, expect } from "@playwright/test";

test.use({ storageState: "tests/e2e/.auth/user.json" });

test.describe("作业管理", () => {
  test("班级详情页 - 作业管理 Tab + 布置作业弹窗", async ({ page }) => {
    test.setTimeout(60000);

    // 进入班级管理
    await page.goto("https://ems-dev-claude.ben-le.net/classes");

    // 如果被重定向到登录页，先登录
    if (page.url().includes("/login")) {
      await page.getByLabel("用户名").fill("admin");
      await page.getByLabel("密码").fill("abc123");
      await page.getByRole("button", { name: "登录" }).click();
      await expect(page).toHaveURL(/\/$/, { timeout: 15_000 });
      await page.goto("https://ems-dev-claude.ben-le.net/classes");
    }

    await page.waitForSelector("table", { timeout: 20000 });

    // 用 page.evaluate 获取班级 ID
    const classId = await page.evaluate(async () => {
      const res = await fetch("/api/classes?page=1&pageSize=1");
      const json = await res.json();
      return json.data?.[0]?.id;
    });
    expect(classId).toBeTruthy();

    // 直接导航到班级详情页
    await page.goto(`https://ems-dev-claude.ben-le.net/classes/${classId}`);

    // 等待详情页加载完成
    await page.waitForSelector('[role="tab"]', { timeout: 20000 });

    // 检查作业管理 Tab 存在
    const homeworkTab = page.locator('[role="tab"]').filter({ hasText: "作业管理" });
    await expect(homeworkTab).toBeVisible({ timeout: 10000 });

    // 点击作业管理 Tab
    await homeworkTab.click();

    // 检查布置作业按钮出现
    const createBtn = page.locator("button").filter({ hasText: "布置作业" });
    await expect(createBtn).toBeVisible({ timeout: 5000 });

    // 点击布置作业
    await createBtn.click();

    // 检查弹窗显示
    const dialog = page.locator('[role="dialog"]');
    await expect(dialog).toBeVisible({ timeout: 5000 });
    await expect(dialog.getByText("作业标题")).toBeVisible();
    await expect(dialog.getByText("作业内容")).toBeVisible();
    await expect(dialog.getByText("截止日期")).toBeVisible();
    await expect(dialog.getByText("提交要求")).toBeVisible();
    await expect(dialog.getByText("发布作业")).toBeVisible();
  });
});
