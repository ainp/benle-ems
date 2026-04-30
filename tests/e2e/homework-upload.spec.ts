import { test, expect } from "@playwright/test";
import path from "path";

// 不依赖 auth setup，自带登录逻辑
test.use({ storageState: { cookies: [], origins: [] } });

const BASE = "https://ems-dev-claude.ben-le.net";

/** 登录 + 打开布置作业弹窗 */
async function openHomeworkDialog(page: import("@playwright/test").Page) {
  await page.goto(`${BASE}/login`);
  await page.getByLabel("用户名").fill("admin");
  await page.getByLabel("密码").fill("abc123");
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/$/, { timeout: 15_000 });

  await page.goto(`${BASE}/classes`);
  await page.waitForSelector("table", { timeout: 20000 });
  const classId = await page.evaluate(async () => {
    const res = await fetch("/api/classes?page=1&pageSize=1");
    const json = await res.json();
    return json.data?.[0]?.id;
  });

  await page.goto(`${BASE}/classes/${classId}`);
  await page.waitForSelector('[role="tab"]', { timeout: 20000 });
  await page.locator('[role="tab"]').filter({ hasText: "作业管理" }).click();
  await page.locator("button").filter({ hasText: "布置作业" }).click();

  const dialog = page.locator('[role="dialog"]');
  await expect(dialog).toBeVisible({ timeout: 5000 });
  return dialog;
}

test.describe("作业上传测试", () => {
  test("上传音频文件 + 进度条显示", async ({ page }) => {
    test.setTimeout(90000);

    const dialog = await openHomeworkDialog(page);

    // 设置音频文件
    const mediaInput = dialog.locator('input[type="file"]').nth(1);
    await mediaInput.evaluate((el: HTMLInputElement) => {
      el.accept = "audio/*";
    });
    await mediaInput.setInputFiles(
      path.resolve("/Users/lvjinjian/Desktop/demo.mp3"),
    );

    // 验证进度条出现
    await expect(dialog.locator('[role="progressbar"]')).toBeVisible({
      timeout: 5000,
    });

    // 验证上传成功 — 编辑器插入音频链接
    await expect(dialog.locator(".tiptap a")).toBeVisible({ timeout: 30000 });
    const link = dialog.locator(".tiptap a").first();
    const href = await link.getAttribute("href");
    expect(href).toContain(".mp3");
    const text = await link.textContent();
    expect(text).toContain("demo.mp3");
  });

  test("上传视频文件", async ({ page }) => {
    test.setTimeout(90000);

    const dialog = await openHomeworkDialog(page);

    const mediaInput = dialog.locator('input[type="file"]').nth(1);
    await mediaInput.evaluate((el: HTMLInputElement) => {
      el.accept = "video/*";
    });
    await mediaInput.setInputFiles(
      path.resolve("/Users/lvjinjian/Desktop/demo.mp4"),
    );

    // 验证上传成功
    await expect(dialog.locator(".tiptap a")).toBeVisible({ timeout: 30000 });
    const link = dialog.locator(".tiptap a").first();
    const href = await link.getAttribute("href");
    expect(href).toContain(".mp4");
    const text = await link.textContent();
    expect(text).toContain("demo.mp4");
  });
});
