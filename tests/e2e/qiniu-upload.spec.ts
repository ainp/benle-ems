import { test, expect } from "@playwright/test";
import path from "path";
import fs from "fs";

/**
 * 七牛云私有 Bucket 上传 + 显示测试
 * 测试目标：生产环境 https://ems.ben-le.cn
 *
 * 覆盖：
 * 1. 获取上传 Token（/api/upload/token）
 * 2. 上传图片到七牛云（直传）
 * 3. /api/file/{key} 代理返回图片内容
 * 4. 校区表单上传公章图片 + 预览显示
 */

// 不依赖 auth setup，自带登录逻辑
test.use({ storageState: { cookies: [], origins: [] } });

const BASE = process.env.E2E_BASE_URL || "https://ems.ben-le.cn";

/** 登录 */
async function login(page: import("@playwright/test").Page) {
  await page.goto(`${BASE}/login`);
  await page.getByLabel("用户名").fill("admin");
  await page.getByLabel("密码").fill("abc123abc");
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/$/, { timeout: 15_000 });
}

/** 创建临时测试图片（1x1 红色 PNG） */
function createTestImage(): string {
  const tmpPath = path.join("/tmp", "ems-test-seal.png");
  // 最小有效 PNG（1x1 红色像素）
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==",
    "base64",
  );
  fs.writeFileSync(tmpPath, png);
  return tmpPath;
}

test.describe("七牛云上传测试", () => {
  test("API: 获取上传 Token 返回正确格式", async ({ page }) => {
    await login(page);

    const tokenRes = await page.evaluate(async () => {
      const res = await fetch("/api/upload/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contentType: "image/jpeg", folder: "test" }),
      });
      return res.json();
    });

    expect(tokenRes.success).toBe(true);
    expect(tokenRes.data.token).toBeTruthy();
    expect(tokenRes.data.key).toMatch(/^test\/\d{8}\/[0-9a-f]+\.jpg$/);
    expect(tokenRes.data.url).toMatch(/^\/api\/file\/test\//);
    expect(tokenRes.data.uploadUrl).toBe("https://up-z2.qiniup.com");
  });

  test("API: /api/file/ 代理 — 不存在的文件返回错误", async ({ page }) => {
    // /api/file/ 是公共路由，不需要登录
    const res = await page.goto(`${BASE}/api/file/nonexistent/file.jpg`);
    expect(res?.status()).toBeGreaterThanOrEqual(400);
  });

  test("UI: 校区公章上传 + 图片显示", async ({ page }) => {
    test.setTimeout(60_000);
    await login(page);

    // 进入设置页面
    await page.goto(`${BASE}/settings`);
    await page.waitForLoadState("networkidle");

    // 点击新增校区
    const addBtn = page.getByRole("button", { name: /新增校区|添加校区/ });
    await addBtn.click();

    const dialog = page.locator('[role="dialog"]');
    await expect(dialog).toBeVisible({ timeout: 5_000 });

    // 找到合同章的上传按钮/区域
    const uploadTrigger = dialog.locator("text=上传公章图片").or(
      dialog.locator("text=更换").or(
        dialog.locator("text=上传"),
      ),
    ).first();

    // 准备测试图片
    const testImage = createTestImage();

    // 设置文件选择器
    const fileChooserPromise = page.waitForEvent("filechooser");
    await uploadTrigger.click();
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles(testImage);

    // 等待上传完成 — 图片预览应该出现
    const preview = dialog.locator('img[alt="公章预览"]');
    await expect(preview).toBeVisible({ timeout: 20_000 });

    // 关键验证：图片 src 应该是 /api/file/ 格式
    const src = await preview.getAttribute("src");
    expect(src).toMatch(/^\/api\/file\//);

    // 关键验证：图片实际加载成功（naturalWidth > 0）
    const loaded = await preview.evaluate((img: HTMLImageElement) => {
      return new Promise<boolean>((resolve) => {
        if (img.complete && img.naturalWidth > 0) {
          resolve(true);
          return;
        }
        img.onload = () => resolve(true);
        img.onerror = () => resolve(false);
        // 超时
        setTimeout(() => resolve(img.naturalWidth > 0), 10_000);
      });
    });
    expect(loaded).toBe(true);

    // 清理：关闭弹窗
    await dialog.locator("button", { hasText: "取消" }).click();

    // 清理测试图片
    fs.unlinkSync(testImage);
  });
});
