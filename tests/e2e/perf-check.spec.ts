import { test } from "@playwright/test";

const ROUTES = [
  { name: "线索管理", path: "/marketing" },
  { name: "学生管理", path: "/students" },
  { name: "订单管理", path: "/orders" },
  { name: "财务管理", path: "/finance" },
  { name: "班级排课", path: "/classes" },
  { name: "课时管理", path: "/class-hours" },
  { name: "优惠管理", path: "/promotions" },
  { name: "数据报表", path: "/reports" },
  { name: "系统设置", path: "/settings" },
];

test.use({ storageState: "tests/e2e/.auth/user.json" });

test("各页面加载耗时（domcontentloaded）", async ({ page }) => {
  const results: { name: string; time: number }[] = [];

  for (const route of ROUTES) {
    const start = Date.now();
    await page.goto(route.path, { waitUntil: "domcontentloaded" });
    // 等待页面主内容渲染
    await page.waitForSelector("main", { timeout: 10000 }).catch(() => {});
    const elapsed = Date.now() - start;
    results.push({ name: route.name, time: elapsed });
  }

  console.log("\n📊 页面加载耗时报告 (Playwright domcontentloaded + main 渲染):");
  console.log("=".repeat(60));
  for (const r of results) {
    const flag = r.time > 3000 ? "🔴" : r.time > 1500 ? "🟡" : "🟢";
    console.log(`${flag} ${r.name.padEnd(10)} ${String(r.time + "ms").padEnd(10)} ${r.time > 3000 ? "⚠️ 慢" : "✓"}`);
  }
  const avg = Math.round(results.reduce((s, r) => s + r.time, 0) / results.length);
  console.log(`\n平均: ${avg}ms`);
  console.log("=".repeat(60));
});

test("API 响应耗时", async ({ page }) => {
  const urls = [
    "/api/auth/session",
    "/api/users?page=1&pageSize=20",
    "/api/roles",
    "/api/campuses",
    "/api/campuses?simple=true",
    "/api/reports",
  ];

  console.log("\n🔍 API 响应耗时:");
  for (const url of urls) {
    const start = Date.now();
    await page.request.get(url);
    const elapsed = Date.now() - start;
    const flag = elapsed > 1000 ? "🔴" : elapsed > 500 ? "🟡" : "🟢";
    console.log(`${flag} ${url}: ${elapsed}ms`);
  }
});
