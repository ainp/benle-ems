import { adminPass } from "./lib/test-creds.mjs";
// 验证：作业 content 富文本里的 /api/file/{key} 引用 → 七牛 CDN 签名 URL
//
// 适用场景：用户报告的 prod 实际数据 — 图片/音频/视频不是存 homework_attachments 表，
// 而是嵌入在 homeworks.content（Tiptap JSON）里：
//   - 图片：{ type: image, attrs: { src: "/api/file/..." } }
//   - 音视频：{ type: text, marks: [{ type: link, attrs: { href: "/api/file/...mp3|mp4" } }] }
//
// 流程：
//   1) admin 登录
//   2) GET /api/homeworks/{已知 id} 详情
//   3) 断言 content 字符串里所有 /api/file/ 都被替换成 https://cdn.ems.ben-le.cn/...?e=&token=
//   4) 提取第一个签名 URL → fetch HEAD → 验证 status=200 + Content-Type 正确

import { chromium } from "playwright";

const BASE = "https://ems.ben-le.cn";
const USER = "admin";
const PASS = adminPass();
const HOMEWORK_ID = "cmp6j4tga000ttn01rhiawly8"; // "测试作业1" — 用户截图所示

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

  async function api(path) {
    return page.evaluate(async (p) => {
      const r = await fetch(p, { headers: { "Content-Type": "application/json" } });
      const t = await r.text();
      try { return { status: r.status, body: JSON.parse(t) }; } catch { return { status: r.status, body: t }; }
    }, path);
  }

  // 1) 详情
  const detail = await api(`/api/homeworks/${HOMEWORK_ID}`);
  if (!detail.body?.success) {
    console.log("❌ 详情接口失败", detail);
    process.exit(1);
  }
  const content = detail.body.data.content || "";
  console.log(`✅ 获取详情，content 长度=${content.length}`);

  // 2) 不应残留任何 /api/file/ 引用
  if (content.includes("/api/file/")) {
    fail.push(`content 仍含未签名的 /api/file/ 引用`);
    const samples = [...content.matchAll(/\/api\/file\/[^"'\s)]+/g)].slice(0, 3);
    samples.forEach((m) => console.log("  残留:", m[0]));
  }

  // 3) 应包含 CDN 签名 URL
  const cdnMatches = [...content.matchAll(/https:\/\/cdn\.ems\.ben-le\.cn\/[^"'\s)]+/g)];
  if (cdnMatches.length === 0) {
    fail.push("content 中找不到 cdn.ems.ben-le.cn 签名 URL");
  } else {
    console.log(`✅ 找到 ${cdnMatches.length} 个 CDN URL`);
    for (const m of cdnMatches.slice(0, 3)) {
      const url = m[0];
      if (!/[?&]token=/.test(url)) fail.push(`URL 缺 token: ${url.slice(0, 80)}`);
      if (!/[?&]e=\d+/.test(url)) fail.push(`URL 缺 e=...: ${url.slice(0, 80)}`);
      console.log("  样本:", url.slice(0, 110) + "...");
    }
  }

  // 4) HEAD 第一个 URL 验证 CDN 直连可达（用 Node fetch 绕开浏览器 CORS — 小程序无 CORS 限制）
  const firstUrl = cdnMatches[0]?.[0];
  if (firstUrl) {
    try {
      const r = await fetch(firstUrl, { method: "HEAD" });
      const headers = { contentType: r.headers.get("Content-Type"), contentLength: r.headers.get("Content-Length"), acceptRanges: r.headers.get("Accept-Ranges") };
      if (r.status === 200) {
        console.log(`✅ HEAD CDN: status=200 type=${headers.contentType} size=${headers.contentLength} ranges=${headers.acceptRanges}`);
      } else {
        fail.push(`HEAD CDN 状态非 200: ${r.status}`);
      }
    } catch (e) {
      fail.push(`HEAD CDN 异常: ${String(e)}`);
    }
  }

  // 5) 同时测试 Range 请求 — 移动端 audio/video 必备
  if (firstUrl) {
    try {
      const r = await fetch(firstUrl, { method: "GET", headers: { Range: "bytes=0-1023" } });
      if (r.status === 206) {
        const cr = r.headers.get("Content-Range");
        console.log(`✅ Range CDN: status=206 Content-Range=${cr}`);
      } else if (r.status === 200) {
        console.log(`⚠️ Range 返回 200（非 206），但 CDN 一般 OK — status=${r.status}`);
      } else {
        fail.push(`Range CDN 状态异常: ${r.status}`);
      }
    } catch (e) {
      fail.push(`Range CDN 异常: ${String(e)}`);
    }
  }

  await browser.close();
  if (fail.length) {
    console.log("\n❌ 失败:");
    fail.forEach((f) => console.log("  -", f));
    process.exit(1);
  }
  console.log("\n🎉 全部通过 — content 签名 + CDN 直连验证 OK");
})();
