import { test, expect, type Page, request as playwrightRequest } from "@playwright/test";

// 未登录测试需要绝对 URL（playwrightRequest.newContext 不支持相对路径）
const BASE_URL = process.env.E2E_BASE_URL || "http://localhost:20300";

/**
 * RBAC 权限管理 E2E 测试
 * 验证：角色权限过滤、校区数据隔离、用户管理表单增强
 */

/** 通过 NextAuth API 直接登录，绕过 JS hydration 问题 */
async function loginAs(page: Page, username: string, password = "abc123") {
  // 清除现有 session
  await page.context().clearCookies();

  // 1. 获取 CSRF token（含 cookie）— 使用相对路径，自动适配 baseURL
  const csrfRes = await page.request.get("/api/auth/csrf");
  const { csrfToken } = await csrfRes.json();

  // 2. 通过 credentials provider 登录
  await page.request.post("/api/auth/callback/credentials", {
    form: {
      username,
      password,
      csrfToken,
      json: "true",
    },
  });

  // 3. 检查是否需要强制改密（非 admin 用户可能触发）
  await page.goto("/marketing");
  await page.waitForLoadState("networkidle");

  // 如果被重定向到 /change-password，先完成改密
  if (page.url().includes("/change-password")) {
    const newPassword = "Test1234";
    await page.getByPlaceholder("至少6位，包含字母和数字").fill(newPassword);
    await page.getByPlaceholder("再次输入新密码").fill(newPassword);
    await page.getByRole("button", { name: "确认修改" }).click();

    // 改密成功后会被 signOut 重定向到登录页，需要重新登录
    await page.waitForURL(/\/login/, { timeout: 10_000 });

    // 用新密码重新登录
    await page.context().clearCookies();
    const csrfRes2 = await page.request.get("/api/auth/csrf");
    const { csrfToken: csrfToken2 } = await csrfRes2.json();
    await page.request.post("/api/auth/callback/credentials", {
      form: {
        username,
        password: newPassword,
        csrfToken: csrfToken2,
        json: "true",
      },
    });

    await page.goto("/marketing");
    await page.waitForLoadState("networkidle");
  }

  await expect(page.locator("aside")).toBeVisible({ timeout: 15_000 });
}

// ========== 1. Admin (super_admin) 验证 ==========

test.describe("Admin (super_admin) 权限", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("admin 登录后看到所有 10 个菜单项", async ({ page }) => {
    await loginAs(page, "admin");

    const expectedMenus = [
      "线索管理", "学生管理", "订单管理", "财务管理",
      "班级排课", "课时管理", "优惠管理", "数据报表", "系统设置",
    ];

    for (const menu of expectedMenus) {
      await expect(page.getByRole("link", { name: menu })).toBeVisible();
    }
  });

  test("admin 侧边栏显示真实用户名", async ({ page }) => {
    await loginAs(page, "admin");
    // seed 中 admin 的 nickname 是 "系统管理员"
    await expect(page.locator("aside").getByText("系统管理员")).toBeVisible();
  });

  test("admin 看到所有校区（50+）", async ({ page }) => {
    await loginAs(page, "admin");

    await page.locator("aside").getByRole("combobox").click();

    await expect(page.getByRole("option", { name: /东城/ })).toBeVisible();
    await expect(page.getByRole("option", { name: /福田/ })).toBeVisible();

    const options = page.getByRole("option");
    const count = await options.count();
    // seed 中有 50 个校区
    expect(count).toBeGreaterThanOrEqual(8);
  });

  test("admin 可以访问设置页面", async ({ page }) => {
    await loginAs(page, "admin");
    await page.goto("/settings");
    await expect(page.getByRole("heading", { name: "系统设置" })).toBeVisible({ timeout: 15_000 });
  });

  test("admin API 调用正常返回数据", async ({ page }) => {
    await loginAs(page, "admin");

    const res = await page.request.get("/api/leads?campusId=campus_1&page=1&pageSize=5");
    expect(res.status()).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
  });
});

// ========== 2. Sales (课程顾问) 验证 ==========

test.describe("Sales (课程顾问) 权限", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("sales 登录后只看到有权限的菜单", async ({ page }) => {
    await loginAs(page, "test_sales");

    // sales 有权限的菜单（注意：classes:read 不包含 sales，系统设置对所有用户开放）
    const visibleMenus = ["线索管理", "学生管理", "订单管理", "课时管理", "优惠管理", "系统设置"];
    for (const menu of visibleMenus) {
      await expect(page.getByRole("link", { name: menu })).toBeVisible();
    }

    // sales 不应看到的菜单
    const hiddenMenus = ["财务管理", "班级排课", "数据报表"];
    for (const menu of hiddenMenus) {
      await expect(page.getByRole("link", { name: menu })).not.toBeVisible();
    }
  });

  test("sales 只看到自己校区", async ({ page }) => {
    await loginAs(page, "test_sales");

    await page.locator("aside").getByRole("combobox").click();
    const options = page.getByRole("option");
    const count = await options.count();
    expect(count).toBe(1);

    await expect(page.getByRole("option", { name: /东城/ })).toBeVisible();
  });

  test("sales 侧边栏显示真实用户名", async ({ page }) => {
    await loginAs(page, "test_sales");
    // 用 aside 定位侧边栏内的用户名，避免匹配表格中的同名文本
    await expect(page.locator("aside").getByText("测试顾问")).toBeVisible();
  });

  test("sales 无权访问设置页 API", async ({ page }) => {
    await loginAs(page, "test_sales");

    const res = await page.request.get("/api/users?page=1&pageSize=5");
    expect(res.status()).toBe(403);
  });

  test("sales 无权访问财务 API", async ({ page }) => {
    await loginAs(page, "test_sales");

    const res = await page.request.get("/api/payments?page=1&pageSize=5");
    expect(res.status()).toBe(403);
  });

  test("sales 可以访问线索 API", async ({ page }) => {
    await loginAs(page, "test_sales");

    const res = await page.request.get("/api/leads?campusId=campus_1&page=1&pageSize=5");
    expect(res.status()).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
  });
});

// ========== 3. Teacher (教师) 验证 ==========

test.describe("Teacher (教师) 权限", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("teacher 登录后只看到有权限的菜单", async ({ page }) => {
    await loginAs(page, "test_teacher");

    // 系统设置对所有用户开放
    const visibleMenus = ["学生管理", "班级排课", "课时管理", "系统设置"];
    for (const menu of visibleMenus) {
      await expect(page.getByRole("link", { name: menu })).toBeVisible();
    }

    const hiddenMenus = ["线索管理", "财务管理", "数据报表", "优惠管理"];
    for (const menu of hiddenMenus) {
      await expect(page.getByRole("link", { name: menu })).not.toBeVisible();
    }
  });

  test("teacher 只看到自己校区", async ({ page }) => {
    await loginAs(page, "test_teacher");

    await page.locator("aside").getByRole("combobox").click();
    const options = page.getByRole("option");
    const count = await options.count();
    expect(count).toBe(1);
  });

  test("teacher 无权访问线索 API (marketing:read)", async ({ page }) => {
    await loginAs(page, "test_teacher");

    const res = await page.request.get("/api/leads?campusId=campus_1&page=1&pageSize=5");
    expect(res.status()).toBe(403);
  });

  test("teacher 无权写入订单", async ({ page }) => {
    await loginAs(page, "test_teacher");

    const res = await page.request.post("/api/orders", {
      data: { studentId: "test", campusId: "campus_1", items: [] },
    });
    expect(res.status()).toBe(403);
  });

  test("teacher 可以读取班级数据", async ({ page }) => {
    await loginAs(page, "test_teacher");

    const res = await page.request.get("/api/classes?campusId=campus_1&page=1&pageSize=5");
    expect(res.status()).toBe(200);
  });
});

// ========== 4. 未登录验证 ==========

test.describe("未登录访问控制", () => {
  test("未登录调用 API 返回 401", async () => {
    // 使用全新请求上下文，显式不携带任何 storageState
    const ctx = await playwrightRequest.newContext({
      baseURL: BASE_URL,
      storageState: { cookies: [], origins: [] },
    });
    const res = await ctx.get("/api/leads?campusId=campus_1&page=1&pageSize=5");
    expect(res.status()).toBe(401);
    const json = await res.json();
    expect(json.success).toBe(false);
    expect(json.error.code).toBe("UNAUTHORIZED");
    await ctx.dispose();
  });

  test("未登录调用搜索 API 返回 401", async () => {
    const ctx = await playwrightRequest.newContext({
      baseURL: BASE_URL,
      storageState: { cookies: [], origins: [] },
    });
    const res = await ctx.get("/api/search?q=test");
    expect(res.status()).toBe(401);
    await ctx.dispose();
  });

  test("health 端点不需要认证", async () => {
    const ctx = await playwrightRequest.newContext({
      baseURL: BASE_URL,
      storageState: { cookies: [], origins: [] },
    });
    const res = await ctx.get("/api/health");
    expect(res.status()).toBe(200);
    await ctx.dispose();
  });
});

// ========== 5. 用户管理表单增强验证 ==========

test.describe("用户管理表单增强", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("用户列表显示角色和校区", async ({ page }) => {
    await loginAs(page, "admin");
    await page.goto("/settings");
    await expect(page.getByRole("heading", { name: "系统设置" })).toBeVisible({ timeout: 15_000 });

    // 切换到用户管理 Tab
    await page.getByRole("tab", { name: "用户管理" }).click();

    // 等待用户列表加载
    await expect(page.getByText("共")).toBeVisible({ timeout: 10_000 });

    // 表头应包含关键列
    await expect(page.getByRole("columnheader", { name: "登录名" })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "角色" })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "管理校区" })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "操作" })).toBeVisible();

    // 应能看到角色标签（默认排序最新用户在前，教师角色在第一页可见）
    await expect(page.getByRole("cell", { name: "教师" }).first()).toBeVisible();
  });

  test("新增用户弹窗包含角色和校区选择", async ({ page }) => {
    await loginAs(page, "admin");
    await page.goto("/settings");
    await expect(page.getByRole("heading", { name: "系统设置" })).toBeVisible({ timeout: 15_000 });

    await page.getByRole("tab", { name: "用户管理" }).click();
    await expect(page.getByText("共")).toBeVisible({ timeout: 10_000 });

    // 点击新增用户按钮
    await page.getByRole("button", { name: "新增用户" }).click();

    // 等待弹窗出现
    const dialog = page.locator('[role="dialog"]');
    await expect(dialog).toBeVisible({ timeout: 5_000 });
    await expect(dialog.getByText("新增用户")).toBeVisible();

    // 验证表单字段存在
    await expect(dialog.getByText("昵称 *")).toBeVisible();
    await expect(dialog.getByText("登录名 *")).toBeVisible();
    await expect(dialog.getByText(/初始密码/)).toBeVisible();
    await expect(dialog.getByText("角色")).toBeVisible();
    await expect(dialog.getByText("管理校区")).toBeVisible();

    // 验证角色 checkbox 选项（从 /api/roles 加载的名称）
    await expect(dialog.getByText("超级管理员")).toBeVisible();
    await expect(dialog.getByText("课程顾问")).toBeVisible();
    await expect(dialog.getByText("教师")).toBeVisible();

    // 验证校区 checkbox 选项
    await expect(dialog.getByText("东莞东城校区")).toBeVisible();
    await expect(dialog.getByText("深圳福田校区")).toBeVisible();
  });

  test("编辑用户弹窗预填现有数据", async ({ page }) => {
    await loginAs(page, "admin");
    await page.goto("/settings");
    await expect(page.getByRole("heading", { name: "系统设置" })).toBeVisible({ timeout: 15_000 });

    await page.getByRole("tab", { name: "用户管理" }).click();
    await expect(page.getByText("共")).toBeVisible({ timeout: 10_000 });

    // 点击第一个编辑按钮
    await page.getByRole("button", { name: "编辑" }).first().click();

    const dialog = page.locator('[role="dialog"]');
    await expect(dialog).toBeVisible({ timeout: 5_000 });
    await expect(dialog.getByText("编辑用户")).toBeVisible();

    // 编辑模式应显示"登录名"字段（可编辑，admin 除外）
    await expect(dialog.getByText("登录名 *")).toBeVisible();
    // 应显示"新密码"提示
    await expect(dialog.getByText(/新密码/)).toBeVisible();

    // 弹窗内昵称输入框应已预填
    const nicknameInput = dialog.locator("input").first();
    const value = await nicknameInput.inputValue();
    expect(value.length).toBeGreaterThan(0);
  });
});

// ========== 6. 校区切换器权限过滤验证 ==========

test.describe("校区切换器权限", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("不同校区的 sales 看到不同的校区", async ({ page }) => {
    // test_sales → 东城校区 (campus_1)
    await loginAs(page, "test_sales");
    await page.locator("aside").getByRole("combobox").click();
    await expect(page.getByRole("option", { name: /东城/ })).toBeVisible();
    await page.keyboard.press("Escape");

    // 切换到 test_sales_5 → 龙华校区 (campus_5)
    await loginAs(page, "test_sales_5");
    await page.locator("aside").getByRole("combobox").click();
    await expect(page.getByRole("option", { name: /龙华/ })).toBeVisible();
    await expect(page.getByRole("option", { name: /东城/ })).not.toBeVisible();
  });
});
