import { defineConfig, devices } from "@playwright/test";
import { config as loadEnv } from "dotenv";

// AB 对比测试需旧系统 prod 凭证（LEGACY_USERNAME / LEGACY_PASSWORD）。
// 从 gitignored 的本地 env 文件加载进 process.env——必须在 defineConfig 之前、
// worker 进程 fork 之前注入，子进程才能继承（凭证绝不硬编码进仓库）。
loadEnv({ path: ".env.development.local" });
// 测试登录凭据单一来源（gitignored）：ADMIN_PASS。与 scripts/lib/test-creds.mjs 的 adminPass() 同源。
// override:true 确保测试凭据优先于其它 env，绝不硬编码明文密码。
loadEnv({ path: ".env.test.local", override: true });

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false, // 顺序执行，避免数据竞争
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: "html",
  timeout: 30_000,

  use: {
    baseURL: process.env.E2E_BASE_URL || "http://localhost:20300",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },

  projects: [
    // 先登录并保存认证状态
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        storageState: "tests/e2e/.auth/user.json",
      },
      dependencies: ["setup"],
      // 排除 ab 对比测试
      testIgnore: /\.ab\.spec\.ts/,
    },

    // A/B 双轨对比测试：旧系统登录 setup
    { name: "ab-setup", testMatch: /ab\.setup\.ts/ },
    {
      name: "ab-comparison",
      testMatch: /\.ab\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        baseURL: process.env.E2E_BASE_URL || "http://localhost:20300",
      },
      dependencies: ["setup", "ab-setup"],
      timeout: 60_000,
    },
  ],

  // A/B 对比报告生成（仅在 ab-comparison 项目运行时触发）
  globalTeardown: process.env.AB_TEARDOWN
    ? "./tests/e2e/ab/global-teardown.ts"
    : undefined,

  // app-claude 容器提供 Web 服务，无需 Playwright 启动 dev server
  // 运行测试前确保容器已启动：./deploy.sh dev up
});
