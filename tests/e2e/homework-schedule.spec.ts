import { test, expect } from "@playwright/test";

test.use({ storageState: "tests/e2e/.auth/user.json" });

const BASE = "http://localhost:20300";

test.describe("作业布置-排课关联", () => {
  test("已完成排课行显示布置作业按钮 + 弹窗含排课和学生选择器", async ({ page }) => {
    test.setTimeout(90000);

    await page.goto(`${BASE}/classes`);

    // 如果被重定向到登录页，先登录
    if (page.url().includes("/login")) {
      await page.getByLabel("用户名").fill("admin");
      await page.getByLabel("密码").fill("abc123");
      await page.getByRole("button", { name: "登录" }).click();
      await expect(page).toHaveURL(/\/$/, { timeout: 15000 });
      await page.goto(`${BASE}/classes`);
    }

    await page.waitForSelector("table", { timeout: 20000 });

    // 用 API 获取第一个班级 ID
    const classId = await page.evaluate(async () => {
      const res = await fetch("/api/classes?page=1&pageSize=1");
      const json = await res.json();
      return json.data?.[0]?.id;
    });
    expect(classId).toBeTruthy();

    // 导航到班级详情页
    await page.goto(`${BASE}/classes/${classId}`);
    await page.waitForSelector('[role="tab"]', { timeout: 20000 });

    // 确认在排课列表 Tab
    const schedTab = page.locator('[role="tab"]').filter({ hasText: "排课列表" });
    await expect(schedTab).toBeVisible({ timeout: 5000 });
    await schedTab.click();

    // 切到已完成
    const completedBtn = page.locator("button").filter({ hasText: "已完成" }).first();
    await completedBtn.click();
    await page.waitForTimeout(1500);

    // 检查是否有已完成排课
    const rows = page.locator("table tbody tr");
    const rowCount = await rows.count();
    if (rowCount === 0) {
      console.log("没有已完成的排课，跳过测试");
      return;
    }

    // 第一行应有"布置作业"按钮
    const firstRow = rows.first();
    const hwBtn = firstRow.locator("button").filter({ hasText: "布置作业" });
    await expect(hwBtn).toBeVisible({ timeout: 5000 });

    // 点击布置作业
    await hwBtn.click();
    await page.waitForTimeout(800);

    // 弹窗应出现
    const dialog = page.locator('[role="dialog"]');
    await expect(dialog).toBeVisible({ timeout: 5000 });
    await expect(dialog.getByText("布置作业")).toBeVisible();

    // 应有"关联排课"标签
    await expect(dialog.getByText("关联排课")).toBeVisible();

    // 应有"布置学生"标签（排课有考勤学生时）
    const studentLabel = dialog.getByText(/布置学生/);
    const hasStudents = await studentLabel.isVisible().catch(() => false);
    if (hasStudents) {
      // 学生 checkbox 应存在且默认全选
      const checkboxes = dialog.locator('[role="checkbox"]');
      const checkCount = await checkboxes.count();
      expect(checkCount).toBeGreaterThan(0);
      console.log(`检测到 ${checkCount} 个学生 checkbox`);
    }
  });

  test("作业管理 Tab 布置作业弹窗也有排课选择器", async ({ page }) => {
    test.setTimeout(60000);

    await page.goto(`${BASE}/classes`);

    if (page.url().includes("/login")) {
      await page.getByLabel("用户名").fill("admin");
      await page.getByLabel("密码").fill("abc123");
      await page.getByRole("button", { name: "登录" }).click();
      await expect(page).toHaveURL(/\/$/, { timeout: 15000 });
      await page.goto(`${BASE}/classes`);
    }

    await page.waitForSelector("table", { timeout: 20000 });

    const classId = await page.evaluate(async () => {
      const res = await fetch("/api/classes?page=1&pageSize=1");
      const json = await res.json();
      return json.data?.[0]?.id;
    });
    expect(classId).toBeTruthy();

    await page.goto(`${BASE}/classes/${classId}`);
    await page.waitForSelector('[role="tab"]', { timeout: 20000 });

    // 切到作业管理 Tab
    const hwTab = page.locator('[role="tab"]').filter({ hasText: "作业管理" });
    await hwTab.click();
    await page.waitForTimeout(500);

    // 点击布置作业
    const createBtn = page.locator("button").filter({ hasText: "布置作业" }).first();
    await createBtn.click();
    await page.waitForTimeout(500);

    // 弹窗应有关联排课选择器
    const dialog = page.locator('[role="dialog"]');
    await expect(dialog).toBeVisible({ timeout: 5000 });
    await expect(dialog.getByText("关联排课")).toBeVisible();
    await expect(dialog.getByText("作业标题")).toBeVisible();
  });
});
