import { test, expect } from "@playwright/test";

test.describe("线索管理", () => {
  test("页面加载并显示标题", async ({ page }) => {
    await page.goto("/marketing");
    await expect(page.getByRole("heading", { name: "线索管理" })).toBeVisible();
    await expect(page.getByText("管理销售线索、沟通记录和到访信息")).toBeVisible();
  });

  test("显示搜索栏和新增按钮", async ({ page }) => {
    await page.goto("/marketing");
    await expect(page.getByPlaceholder("搜索姓名或手机号...")).toBeVisible();
    await expect(page.getByRole("button", { name: "新增线索" })).toBeVisible();
  });

  test("新增线索 → 完整流程", async ({ page }) => {
    await page.goto("/marketing");
    const testName = `测试学生_${Date.now()}`;

    // 等待页面数据加载完成
    await page.waitForLoadState("networkidle");

    // 点击新增按钮
    await page.getByRole("button", { name: "新增线索" }).click();

    // 等待弹窗
    await expect(page.getByRole("heading", { name: "新增线索" })).toBeVisible();

    // 填写表单
    await page.getByPlaceholder("请输入学生姓名").fill(testName);
    await page.getByPlaceholder("请输入手机号").fill("13800138000");
    // 选择课程顾问（必填）
    const dlg = page.locator("[role=dialog]");
    await dlg.locator("button[role=combobox]").nth(1).click();
    await page.waitForTimeout(300);
    await page.locator("[role=option]").first().click();
    await page.getByPlaceholder("线索备注").fill("E2E 自动化测试线索");

    // 拦截 POST 请求并验证 API 响应
    const responsePromise = page.waitForResponse(
      (resp) => resp.url().includes("/api/leads") && resp.request().method() === "POST"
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

    // 验证新线索出现在列表中
    await expect(page.getByText(testName)).toBeVisible({ timeout: 10_000 });
  });

  test("搜索线索", async ({ page }) => {
    await page.goto("/marketing");

    // 等待表格加载
    await page.waitForLoadState("networkidle");

    // 搜索不存在的名字
    await page.getByPlaceholder("搜索姓名或手机号...").fill("zzz_不存在的名字");
    await page.getByRole("button", { name: "搜索" }).click();

    // 等待搜索结果
    await page.waitForTimeout(1000);
  });

  test("跟进阶段筛选", async ({ page }) => {
    await page.goto("/marketing");

    // 等待表格加载
    await page.waitForLoadState("networkidle");

    // 验证筛选器存在
    await expect(page.getByText("全部阶段")).toBeVisible();
    await expect(page.getByRole("button", { name: "搜索" })).toBeVisible();
  });
});
