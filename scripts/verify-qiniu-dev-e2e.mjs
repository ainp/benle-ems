#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// dev 七牛端到端连通性验证
//
// 验证项：
//   1) dev 容器 env 已加载（QINIU_BUCKET=ems-dev / QINIU_CDN_URL=https://cdn-dev...）
//   2) 服务端 /api/upload 真实上传一个 PNG → 返回 { key, url }
//   3) signAttachmentUrl 把 /api/file/{key} 签成 cdn-dev 域名 + token URL
//   4) curl GET 签名 URL → HTTP 200（证明 bucket 存在 + CDN 域名解析 + Referer 白名单不拦）
//   5) curl 用 evil referer → 403（验证 referer 防盗链已配，如果你关了就 200，也 OK）
//   6) 测试文件清理（删 ems-dev 上的测试对象）

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

// 1) 容器 env 验证
const env = execSync(`docker exec app-claude printenv QINIU_BUCKET QINIU_CDN_URL`, { encoding: "utf8" }).trim();
if (env.includes("ems-dev") && env.includes("cdn-dev")) {
  ok(`dev 容器七牛 env 已加载: ${env.replace(/\n/g, " | ")}`);
} else {
  fail(`dev 容器七牛 env 异常: ${env}`); process.exit(1);
}

// 2) Playwright 登录 → /api/upload 真实上传
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
const page = await ctx.newPage();
await page.goto(`${BASE}/login`);
await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
await page.fill('input[type="password"]', ADMIN_PASS);
await page.click('button[type="submit"]');
await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

// 构造 1x1 透明 PNG（base64 解码后 67 字节）
const PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

const uploadResult = await page.evaluate(async ({ b64 }) => {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  const blob = new Blob([bytes], { type: "image/png" });
  const fd = new FormData();
  fd.append("file", new File([blob], `__E2E_qiniu_dev_${Date.now()}.png`, { type: "image/png" }));
  fd.append("folder", "homework/dev-e2e");
  const r = await fetch("/api/upload", { method: "POST", body: fd });
  return { status: r.status, body: await r.json() };
}, { b64: PNG_B64 });

if (uploadResult.status !== 200 || !uploadResult.body.success) {
  fail(`/api/upload 失败: ${JSON.stringify(uploadResult)}`);
  await browser.close();
  process.exit(1);
}
const { key, url } = uploadResult.body.data;
ok(`/api/upload 成功 key=${key.slice(0, 50)}...`);

// 3) 调 /api/upload/sign 把 /api/file/{key} 转 CDN URL
const signed = await page.evaluate(async ({ url }) => {
  const r = await fetch("/api/upload/sign", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ urls: [url] }),
  });
  return { status: r.status, body: await r.json() };
}, { url });

const signedUrl = signed.body?.data?.[url];
if (signed.status !== 200 || !signedUrl) {
  fail(`/api/upload/sign 失败: ${JSON.stringify(signed)}`);
  await browser.close();
  process.exit(1);
}
if (signedUrl.startsWith("https://cdn-dev.ems.ben-le.cn/") && signedUrl.includes("token=")) {
  ok(`CDN URL 签名 OK: ${signedUrl.slice(0, 100)}...`);
} else {
  fail(`签名 URL 异常: ${signedUrl}`);
  await browser.close();
  process.exit(1);
}

await browser.close();

// 4) curl GET 签名 URL → 200
try {
  const curlOut = execSync(`curl -sSI "${signedUrl}" | head -1`, { encoding: "utf8" }).trim();
  if (curlOut.includes("200")) ok(`CDN 直拉文件 200: ${curlOut}`);
  else fail(`CDN 直拉非 200: ${curlOut}`);
} catch (e) {
  fail(`curl GET 失败: ${e.message}`);
}

// 5) referer 防盗链测试（如果用户关了防盗链，evil referer 也会 200，仅 note 输出，不算失败）
try {
  const curlEvil = execSync(`curl -sSI -e "https://evil.example.com/" "${signedUrl}" | head -1`, { encoding: "utf8" }).trim();
  if (curlEvil.includes("403")) ok(`Referer 防盗链生效（evil → 403）`);
  else note(`Referer 防盗链未开启或全放行（evil → ${curlEvil.split(" ")[1]}）`);
} catch (e) {
  note(`curl referer 测试失败: ${e.message}`);
}

// 6) 测试文件清理（用 prisma 桶 admin SDK 删，容器内）
try {
  const cleanScript = `
    (async () => {
      const qiniu = require('qiniu');
      const mac = new qiniu.auth.digest.Mac(process.env.QINIU_ACCESS_KEY, process.env.QINIU_SECRET_KEY);
      const cfg = new qiniu.conf.Config();
      const bm = new qiniu.rs.BucketManager(mac, cfg);
      await new Promise((resolve, reject) => {
        bm.delete(process.env.QINIU_BUCKET, '${key}', (err, body, info) => {
          if (err) reject(err);
          else resolve({ status: info.statusCode, body });
        });
      }).then(r => console.log('DELETE:' + JSON.stringify(r))).catch(e => console.log('DELETE_ERR:' + e.message));
    })();
  `;
  const b64 = Buffer.from(cleanScript).toString("base64");
  const out = execSync(
    `docker exec app-claude node -e "eval(Buffer.from('${b64}','base64').toString())"`,
    { encoding: "utf8" },
  );
  if (out.includes("DELETE:") && out.includes('"status":200')) ok(`七牛测试文件已删除`);
  else note(`测试文件删除返回: ${out.trim()}（手动确认 ems-dev 桶里 ${key} 是否残留）`);
} catch (e) {
  note(`清理失败: ${e.message}`);
}

if (process.exitCode) console.log("\n❌ 七牛端到端验证部分失败"); else console.log("\n✅ 七牛端到端 dev 验证全绿");
