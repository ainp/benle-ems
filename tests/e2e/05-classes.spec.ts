import { test, expect } from "@playwright/test";

test.describe("班级排课", () => {
  test("页面加载并显示 Tab", async ({ page }) => {
    await page.goto("/classes");
    await expect(page.getByRole("heading", { name: "班级排课" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "班级管理" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "教室管理" })).toBeVisible();
  });

  test("班级管理 Tab 显示新增按钮和搜索框", async ({ page }) => {
    await page.goto("/classes");
    await expect(page.getByRole("button", { name: "新增班级" })).toBeVisible();
    await expect(page.getByPlaceholder("搜索班级名称/编号...")).toBeVisible();
  });

  test("切换到教室管理 Tab", async ({ page }) => {
    await page.goto("/classes");
    await page.getByRole("tab", { name: "教室管理" }).click();
    await expect(page.getByRole("button", { name: "新增教室" })).toBeVisible();
  });

  test("新增教室 → 弹窗显示", async ({ page }) => {
    await page.goto("/classes");
    await page.getByRole("tab", { name: "教室管理" }).click();
    await page.getByRole("button", { name: "新增教室" }).click();
    await expect(page.getByRole("heading", { name: "新增教室" })).toBeVisible();

    // 验证表单字段（通过 id 关联的 label）
    await expect(page.getByLabel(/教室名称/)).toBeVisible();
    await expect(page.getByLabel(/最大人数/)).toBeVisible();

    // 取消
    await page.getByRole("button", { name: "取消" }).click();
    await expect(page.getByRole("heading", { name: "新增教室" })).toBeHidden();
  });

  test("新增班级 → 弹窗显示", async ({ page }) => {
    await page.goto("/classes");
    await page.getByRole("button", { name: "新增班级" }).click();
    await expect(page.getByRole("heading", { name: "新增班级" })).toBeVisible();

    // 验证表单字段
    await expect(page.getByLabel(/班级名称/)).toBeVisible();

    // 取消
    await page.getByRole("button", { name: "取消" }).click();
    await expect(page.getByRole("heading", { name: "新增班级" })).toBeHidden();
  });
});
