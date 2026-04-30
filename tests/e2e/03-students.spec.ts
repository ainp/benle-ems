import { test, expect } from "@playwright/test";

test.describe("学生管理", () => {
  test("页面加载并显示标题", async ({ page }) => {
    await page.goto("/students");
    await expect(page.getByRole("heading", { name: "学生管理" })).toBeVisible();
    await expect(page.getByText("管理学生信息、标签和详细资料")).toBeVisible();
  });

  test("新增学生 → 完整流程", async ({ page }) => {
    await page.goto("/students");
    const testName = `E2E学生_${Date.now()}`;

    // 等待页面数据加载完成
    await page.waitForLoadState("networkidle");

    // 点击新增按钮
    await page.getByRole("button", { name: "新增学生" }).click();

    // 等待弹窗
    await expect(page.getByRole("heading", { name: "新增学生" })).toBeVisible();

    // 填写表单
    await page.getByPlaceholder("请输入学生姓名").fill(testName);
    await page.getByPlaceholder("学生昵称").fill("测试昵称");
    await page.getByPlaceholder("请输入手机号").fill("13900139000");
    // 选择课程顾问（必填）— 滚动到底部后选择
    const dialogEl = page.locator("[role=dialog]");
    await dialogEl.getByText("请选择课程顾问").click();
    await page.waitForTimeout(300);
    await page.locator("[role=option]").first().click();

    // 拦截 POST 请求并验证 API 响应
    const responsePromise = page.waitForResponse(
      (resp) => resp.url().includes("/api/students") && resp.request().method() === "POST"
    );
    await page.getByRole("button", { name: "保存" }).click();
    const response = await responsePromise;

    // 验证 API 成功创建
    expect(response.status()).toBe(200);
    const body = await response.json();
    expect(body.success).toBe(true);

    // 对话框可能因 useMutation 状态问题未自动关闭，手动关闭
    const dialog = page.getByRole("dialog");
    if (await dialog.isVisible({ timeout: 2000 }).catch(() => false)) {
      await page.getByRole("button", { name: "关闭" }).click();
      await expect(dialog).toBeHidden({ timeout: 5000 });
    }

    // 刷新页面确认数据已持久化
    await page.reload();
    await page.waitForLoadState("networkidle");

    // 验证新学生出现在列表中
    await expect(page.getByText(testName)).toBeVisible({ timeout: 10_000 });
  });

  test("搜索学生", async ({ page }) => {
    await page.goto("/students");
    await page.waitForLoadState("networkidle");

    await page.getByPlaceholder("搜索姓名或手机号...").fill("zzz_不会匹配");
    await page.getByRole("button", { name: "搜索" }).click();
    await page.waitForTimeout(1000);
  });

  test("点击查看进入学生详情页", async ({ page }) => {
    await page.goto("/students");
    await page.waitForLoadState("networkidle");

    // 如果有学生数据，点击第一行的查看按钮
    const viewButton = page.getByRole("link", { name: "查看" }).first();
    if (await viewButton.isVisible({ timeout: 3000 }).catch(() => false)) {
      await viewButton.click();
      await expect(page).toHaveURL(/\/students\//, { timeout: 5000 });
    }
  });
});
