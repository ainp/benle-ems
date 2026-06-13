import { adminPass } from "./lib/test-creds.mjs";
// PC 端端到端：admin 登录 → 进班级 → 打开作业详情 → 验证图片/音视频是否真的渲染 + 加载成功
// 输出：
//   1) service 返回的 content 字段（前 200 字）
//   2) DOM 里 <img> / <audio> / <video> 元素数量及 src
//   3) 所有 cdn.ems.ben-le.cn 网络请求的 status + content-type
//   4) 关键失败列表

import { chromium } from "playwright";

const BASE = "https://ems.ben-le.cn";
const USER = "admin";
const PASS = adminPass();
const CLASS_ID = "cmp5dz3ri001jlg01qrwcki9g";
const HOMEWORK_ID = "cmp6j4tga000ttn01rhiawly8";

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();

  const cdnReqs = [];
  page.on("response", (r) => {
    const url = r.url();
    if (url.includes("cdn.ems.ben-le.cn")) {
      cdnReqs.push({ url, status: r.status(), type: r.headers()["content-type"] || "?" });
    }
  });

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"]', USER);
  await page.fill('input[type="password"]', PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  console.log("✅ 登录\n");

  // 1) 拿 service 返回的原始 content
  const detail = await page.evaluate(async (id) => {
    const r = await fetch(`/api/homeworks/${id}`);
    return r.json();
  }, HOMEWORK_ID);
  const content = detail.data?.content || "";
  console.log("📦 service 返回 content 长度:", content.length);
  console.log("content 前 300 字:", content.slice(0, 300));
  console.log("");

  const allMatches = [...content.matchAll(/https:\/\/cdn\.ems\.ben-le\.cn\/[^"\s]+/g)];
  console.log(`📌 content 中 CDN URL 数量: ${allMatches.length}`);
  allMatches.forEach((m, i) => console.log(`  [${i}]`, m[0].slice(0, 120) + "..."));
  console.log("");

  const oldRefs = [...content.matchAll(/\/api\/file\/[^"\s]+/g)];
  if (oldRefs.length > 0) {
    console.log(`❌ 发现 ${oldRefs.length} 个未签名 /api/file/ 引用残留:`);
    oldRefs.slice(0, 3).forEach((m) => console.log("  ", m[0]));
    console.log("");
  }

  // 2) 真实渲染并截图
  await page.goto(`${BASE}/classes/${CLASS_ID}`);
  await page.waitForLoadState("networkidle");
  await page.getByText(/作业管理/).first().click().catch(() => {});
  await page.waitForTimeout(800);
  await page.getByRole("button", { name: /查看/ }).first().click();
  await page.waitForSelector('[role="dialog"]', { timeout: 5000 });
  await page.waitForTimeout(3000); // 等图片/音视频元素都拿到响应

  const domInfo = await page.evaluate(() => {
    const dlg = document.querySelector('[role="dialog"]');
    if (!dlg) return { error: "找不到对话框" };
    const imgs = Array.from(dlg.querySelectorAll("img")).map((i) => ({
      src: i.src,
      naturalWidth: i.naturalWidth,
      naturalHeight: i.naturalHeight,
      complete: i.complete,
    }));
    const auds = Array.from(dlg.querySelectorAll("audio")).map((a) => ({
      src: a.querySelector("source")?.src || a.src,
      readyState: a.readyState,
      networkState: a.networkState,
      error: a.error?.code ?? null,
    }));
    const vids = Array.from(dlg.querySelectorAll("video")).map((v) => ({
      src: v.querySelector("source")?.src || v.src,
      readyState: v.readyState,
      networkState: v.networkState,
      videoWidth: v.videoWidth,
      videoHeight: v.videoHeight,
      error: v.error?.code ?? null,
    }));
    return { imgs, auds, vids };
  });

  console.log("🖼  DOM 中元素：");
  console.log(`  <img>   x ${domInfo.imgs.length}`);
  domInfo.imgs.forEach((i, idx) => {
    const ok = i.complete && i.naturalWidth > 0;
    console.log(`    [${idx}] ${ok ? "✅" : "❌"} ${i.naturalWidth}x${i.naturalHeight} | ${i.src.slice(0, 90)}...`);
  });
  console.log(`  <audio> x ${domInfo.auds.length}`);
  domInfo.auds.forEach((a, idx) => {
    console.log(`    [${idx}] readyState=${a.readyState} networkState=${a.networkState} err=${a.error} | ${a.src.slice(0, 90)}...`);
  });
  console.log(`  <video> x ${domInfo.vids.length}`);
  domInfo.vids.forEach((v, idx) => {
    console.log(`    [${idx}] ${v.videoWidth}x${v.videoHeight} readyState=${v.readyState} err=${v.error} | ${v.src.slice(0, 90)}...`);
  });
  console.log("");

  console.log(`🌐 CDN 网络请求总数: ${cdnReqs.length}`);
  cdnReqs.forEach((r, i) => {
    const flag = r.status === 200 || r.status === 206 ? "✅" : "❌";
    console.log(`  [${i}] ${flag} ${r.status} ${r.type} | ${r.url.slice(0, 100)}...`);
  });

  const failed = cdnReqs.filter((r) => r.status !== 200 && r.status !== 206);
  if (failed.length > 0) {
    console.log(`\n❌ 失败请求详情（前 3 条完整 URL）:`);
    failed.slice(0, 3).forEach((r) => console.log(`  status=${r.status}`, r.url));
  }

  await page.screenshot({ path: "/tmp/homework-detail-prod.png", fullPage: true });
  console.log("\n📸 截图: /tmp/homework-detail-prod.png");

  await browser.close();
})();
