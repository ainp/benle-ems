/**
 * 旧系统登录辅助模块
 * 支持 API 登录（优先）和 UI 回退登录两种方式
 */
import { BrowserContext, Page } from "@playwright/test";

// 旧系统常量
export const LEGACY_URL = "https://ems.beloveddrama.com";
export const LEGACY_API = "https://api.beloveddrama.com/admin-api";
export const TENANT_ID = "1";

/**
 * 旧系统 prod 登录凭证：禁止硬编码，从 env 读取（沿用 LEGACY_DB_* 约定）。
 * 跑 AB 对比测试前需在 .env.development.local（已 gitignore）配置 LEGACY_USERNAME / LEGACY_PASSWORD。
 * ⚠️ 惰性解析：仅在实际发起登录时才校验/抛错，绝不在模块顶层抛——
 *    否则 Playwright 收集阶段 import 本模块即崩，会拖垮整个 e2e（含非 AB 用例）。
 */
function getLegacyCreds(): { username: string; password: string } {
  const username = process.env.LEGACY_USERNAME;
  const password = process.env.LEGACY_PASSWORD;
  if (!username || !password) {
    throw new Error(
      "缺少旧系统登录凭证：请在 .env.development.local 配置 LEGACY_USERNAME / LEGACY_PASSWORD（AB 对比测试用，绝不硬编码进仓库）",
    );
  }
  return { username, password };
}

/**
 * 检查当前页面是否在登录页
 */
async function isOnLoginPage(page: Page): Promise<boolean> {
  // 检查是否有登录表单的标志性元素
  const loginBtn = page.locator("button").filter({ hasText: "登录" });
  return loginBtn.isVisible({ timeout: 2000 }).catch(() => false);
}

/**
 * API 方式登录旧系统
 * POST 登录接口获取 token → 注入 localStorage → 导航验证
 */
export async function loginLegacyViaApi(page: Page): Promise<void> {
  const { username, password } = getLegacyCreds();
  // 先访问旧系统页面以建立 origin（localStorage 需要同源）
  await page.goto(LEGACY_URL, { waitUntil: "domcontentloaded" });

  // 通过 API 获取 token
  const response = await page.request.post(`${LEGACY_API}/system/auth/login`, {
    headers: {
      "tenant-id": TENANT_ID,
      "Content-Type": "application/json",
    },
    data: { username, password },
  });

  if (!response.ok()) {
    throw new Error(`旧系统 API 登录失败: ${response.status()}`);
  }

  const body = await response.json();
  const accessToken = body.data?.accessToken;
  const refreshToken = body.data?.refreshToken;
  if (!accessToken) {
    throw new Error("旧系统 API 登录返回中无 accessToken");
  }

  // 注入 token 到 localStorage
  // lessons.md #10: token 格式为 { c: value, e: expiry }
  // 芋道系统还需要 REFRESH_TOKEN 和 TENANT_ID
  await page.evaluate(
    ({ access, refresh, tenantId }) => {
      const expiry = Date.now() + 86400000;
      localStorage.setItem(
        "ACCESS_TOKEN",
        JSON.stringify({ c: access, e: expiry })
      );
      if (refresh) {
        localStorage.setItem(
          "REFRESH_TOKEN",
          JSON.stringify({ c: refresh, e: expiry })
        );
      }
      localStorage.setItem(
        "TENANT_ID",
        JSON.stringify({ c: tenantId, e: expiry })
      );
    },
    { access: accessToken, refresh: refreshToken, tenantId: TENANT_ID }
  );

  // 刷新页面使 token 生效
  await page.goto(LEGACY_URL, { waitUntil: "networkidle", timeout: 20_000 });
}

/**
 * UI 方式登录旧系统
 * 填写登录表单 → 点击登录 → 等待跳转
 * 注：lessons.md #1 说 Playwright 中滑块验证码可能被跳过
 */
export async function loginLegacyViaUI(page: Page): Promise<void> {
  const { username, password } = getLegacyCreds();
  // 如果不在登录页，先导航过去
  if (!(await isOnLoginPage(page))) {
    await page.goto(LEGACY_URL, { waitUntil: "networkidle" });
  }

  // 截图中看到的字段顺序：租户名(本乐戏剧) → 用户名 → 密码
  // placeholder: "请输入用户名", "请输入密码"
  const usernameInput = page.locator('input[placeholder="请输入用户名"]');
  const passwordInput = page.locator('input[placeholder="请输入密码"]');

  await usernameInput.fill(username);
  await passwordInput.fill(password);

  // 点击登录按钮
  await page.locator("button").filter({ hasText: "登录" }).click();

  // 等待跳转离开登录页（SPA hash 路由，检查页面内容变化）
  await page.waitForFunction(
    () => {
      // 登录成功后登录按钮应该消失
      const loginBtn = document.querySelector("button");
      return !loginBtn || loginBtn.textContent?.trim() !== "登录";
    },
    { timeout: 15_000 }
  );

  // 额外等待页面加载
  await page.waitForTimeout(2000);
}

/**
 * 登录旧系统：API 优先，如果仍在登录页则回退 UI
 */
export async function loginLegacy(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();

  try {
    // 尝试 API 登录
    await loginLegacyViaApi(page);

    // 检查是否仍在登录页
    if (await isOnLoginPage(page)) {
      console.warn("API 注入 token 后仍在登录页，回退到 UI 登录");
      await loginLegacyViaUI(page);
    }
  } catch (error) {
    console.warn(`API 登录失败，回退到 UI 登录: ${error}`);
    await loginLegacyViaUI(page);
  }

  return page;
}
