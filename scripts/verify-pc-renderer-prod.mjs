import { adminPass } from "./lib/test-creds.mjs";
// 验证 PC 后台 ContentRenderer 渲染：用 Playwright 打开作业详情页，
// 检查 DOM 中是否出现 <audio> + <video> 元素，并验证 src 指向 CDN。

import { chromium } from "playwright";

const BASE = "https://ems.ben-le.cn";
const USER = "admin";
const PASS = adminPass();
const CLASS_ID = "cmp5dz3ri001jlg01qrwcki9g"; // 30课时班 - 截图 URL 直接拿到
const HOMEWORK_ID = "cmp6j4tga000ttn01rhiawly8"; // 测试作业1

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  const fail = [];

  await page.goto(`${BASE}/login`);
  await page.fill('input[type="text"], input[name="username"]', USER);
  await page.fill('input[type="password"]', PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  console.log("✅ 登录");

  // 进班级详情，切到作业 tab，触发作业详情对话框
  await page.goto(`${BASE}/classes/${CLASS_ID}`);
  await page.waitForLoadState("networkidle");
  // 切到作业 tab — 文本"作业管理"
  await page.getByText(/作业管理/).first().click().catch(() => {});
  await page.waitForTimeout(800);

  // 点"测试作业1"详情 — 直接调 API 渲染对话框麻烦，改成 UI 路径
  const detailBtn = page.locator("text=测试作业1").first();
  await detailBtn.scrollIntoViewIfNeeded();
  await detailBtn.click({ trial: false }).catch(() => {});
  // 该 row 有「查看」按钮
  const seeBtn = page.getByRole("button", { name: /查看/ }).first();
  if (await seeBtn.isVisible()) await seeBtn.click();
  await page.waitForTimeout(1500);

  // 等 dialog 出现
  await page.waitForSelector('[role="dialog"]', { timeout: 5000 });
  console.log("✅ 对话框已打开");

  // 找 <audio> 和 <video>
  const audioInfo = await page.evaluate(() => {
    const arr = Array.from(document.querySelectorAll('[role="dialog"] audio'));
    return arr.map((a) => ({ src: a.querySelector("source")?.src || a.src }));
  });
  const videoInfo = await page.evaluate(() => {
    const arr = Array.from(document.querySelectorAll('[role="dialog"] video'));
    return arr.map((v) => ({ src: v.querySelector("source")?.src || v.src }));
  });
  const imgInfo = await page.evaluate(() => {
    const arr = Array.from(document.querySelectorAll('[role="dialog"] img'));
    return arr.map((i) => ({ src: i.src }));
  });

  console.log(`audio 数: ${audioInfo.length}`, audioInfo);
  console.log(`video 数: ${videoInfo.length}`, videoInfo);
  console.log(`img   数: ${imgInfo.length}`, imgInfo.map((i) => i.src.slice(0, 80)));

  if (audioInfo.length === 0) fail.push("没有渲染出 <audio> 元素");
  if (videoInfo.length === 0) fail.push("没有渲染出 <video> 元素");
  const audSrc = audioInfo[0]?.src || "";
  const vidSrc = videoInfo[0]?.src || "";
  if (audSrc && !audSrc.includes("cdn.ems.ben-le.cn")) fail.push(`audio src 不是 CDN: ${audSrc}`);
  if (vidSrc && !vidSrc.includes("cdn.ems.ben-le.cn")) fail.push(`video src 不是 CDN: ${vidSrc}`);

  await browser.close();
  if (fail.length) {
    console.log("\n❌ 失败:");
    fail.forEach((f) => console.log("  -", f));
    process.exit(1);
  }
  console.log("\n🎉 PC 端 audio/video 元素都渲染出来且 src 指向 CDN");
})();
