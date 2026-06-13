// L1+L2 UI 自验（独立脚本，绕开过期的 auth.setup 硬编码凭证）。
// 凭证从 env 读（set -a; . ./.env.test.local; set +a），绝不硬编码。
// 跑法：set -a; . ./.env.test.local 2>/dev/null; set +a; node scripts/ui-verify.mjs
import { chromium } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL || "http://localhost:20300";
const USER = process.env.TEST_ADMIN_USERNAME || "admin";
const PASS = process.env.ADMIN_PASS || process.env.TEST_ADMIN_PASSWORD;

if (!PASS) {
  console.error("缺少密码：请 set -a; . ./.env.test.local; set +a 后再运行（需 ADMIN_PASS）");
  process.exit(1);
}

const browser = await chromium.launch();
const ctx = await browser.newContext();
const page = await ctx.newPage();

try {
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await page.getByLabel("用户名").fill(USER);
  await page.getByLabel("密码").fill(PASS);
  await page.getByRole("button", { name: "登录" }).click();
  await page.waitForURL((u) => !u.pathname.includes("/login"), { timeout: 20_000 });

  await page.goto(`${BASE}/home/admin`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1000);

  const sidebarBg = await page.evaluate(() => {
    const aside = document.querySelector("aside");
    return aside ? getComputedStyle(aside).backgroundColor : "none";
  });
  const bodyFont = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
  const lightBody = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const primaryBtn = await page.evaluate(() => {
    for (const el of Array.from(document.querySelectorAll('button,[class*="bg-primary"]'))) {
      const bg = getComputedStyle(el).backgroundColor;
      if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") return bg;
    }
    return "none";
  });
  await page.screenshot({ path: "output/ui-shots/l2-light.png", fullPage: false });

  const darkBody = await page.evaluate(() => {
    document.documentElement.classList.add("dark");
    return getComputedStyle(document.body).backgroundColor;
  });
  const darkSidebar = await page.evaluate(() => {
    const aside = document.querySelector("aside");
    return aside ? getComputedStyle(aside).backgroundColor : "none";
  });
  await page.waitForTimeout(200);
  await page.screenshot({ path: "output/ui-shots/l2-dark.png", fullPage: false });

  console.log("VERIFY_SIDEBAR_BG:", sidebarBg);
  console.log("VERIFY_BODY_FONT:", bodyFont);
  console.log("VERIFY_LIGHT_BODY:", lightBody);
  console.log("VERIFY_PRIMARY_BTN:", primaryBtn);
  console.log("VERIFY_DARK_BODY:", darkBody);
  console.log("VERIFY_DARK_SIDEBAR:", darkSidebar);
  console.log("VERIFY_RESULT: OK");
} catch (e) {
  console.log("VERIFY_RESULT: FAIL", e?.message || e);
  process.exitCode = 1;
} finally {
  await browser.close();
}
