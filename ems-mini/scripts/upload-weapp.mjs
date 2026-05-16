#!/usr/bin/env node
/**
 * 微信小程序自动上传（体验版）
 *
 * 用法：
 *   npm run upload:weapp                       # 用 package.json version + git commit msg
 *   npm run upload:weapp -- --ver 0.2.0        # 指定版本
 *   npm run upload:weapp -- --desc "校英功能"  # 指定备注
 *
 * 前置：
 *   - dist/ 必须先 `npm run build:weapp` 生成
 *   - private.<appid>.key 放在 ~/.wechat-mini-keys/
 *   - 微信公众平台「小程序代码上传 → IP 白名单」需含本机公网 IP
 *
 * 上传后请去微信公众平台「版本管理」→ 把刚上传的「开发版」设为「体验版」
 */

import ci from "miniprogram-ci";
import { readFileSync, existsSync } from "node:fs";
import { execSync } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(__dirname, "..");
const DIST = resolve(PROJECT_ROOT, "dist");
const PROJECT_CONFIG = JSON.parse(readFileSync(resolve(DIST, "project.config.json"), "utf8"));
const APPID = PROJECT_CONFIG.appid;
const KEY_PATH = resolve(homedir(), ".wechat-mini-keys", `private.${APPID}.key`);

// 解析 --ver / --desc 参数
function arg(flag) {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const pkgVersion = JSON.parse(readFileSync(resolve(PROJECT_ROOT, "package.json"), "utf8")).version;
const gitCommit = (() => {
  try {
    const hash = execSync("git rev-parse --short HEAD", { cwd: PROJECT_ROOT }).toString().trim();
    const msg = execSync("git log -1 --format=%s", { cwd: PROJECT_ROOT }).toString().trim();
    return `${hash} ${msg}`;
  } catch { return "no-git-info"; }
})();
const version = arg("--ver") ?? pkgVersion ?? "0.0.1";
const desc = arg("--desc") ?? gitCommit;

if (!existsSync(KEY_PATH)) {
  console.error(`❌ 上传密钥未找到: ${KEY_PATH}`);
  console.error("   去 https://mp.weixin.qq.com 开发管理 → 开发设置 → 小程序代码上传 → 生成");
  process.exit(1);
}
if (!existsSync(DIST)) {
  console.error(`❌ dist/ 未找到，请先跑 npm run build:weapp`);
  process.exit(1);
}

console.log("=== 微信小程序上传 ===");
console.log(`AppID:   ${APPID}`);
console.log(`版本:    ${version}`);
console.log(`备注:    ${desc}`);
console.log(`产物:    ${DIST}`);
console.log("");

const project = new ci.Project({
  appid: APPID,
  type: "miniProgram",
  projectPath: DIST,
  privateKeyPath: KEY_PATH,
  ignores: ["node_modules/**/*"],
});

try {
  const result = await ci.upload({
    project,
    version,
    desc,
    setting: {
      es6: false,
      es7: false,
      minify: true,
      autoPrefixWXSS: true,
      // dist 已经是 Taro build 产物，无需再 webpack 编译
    },
    onProgressUpdate: () => {},
  });
  console.log("✅ 上传成功");
  if (result?.subPackageInfo) {
    console.log("分包信息:", JSON.stringify(result.subPackageInfo, null, 2));
  }
  console.log("");
  console.log("👉 下一步：去微信公众平台「版本管理」把刚上传的「开发版」设为「体验版」");
  console.log("   https://mp.weixin.qq.com");
} catch (e) {
  console.error("❌ 上传失败:", e.message ?? e);
  if (String(e).includes("40164") || String(e).includes("ip")) {
    console.error("   提示：可能是 IP 白名单未配置，本机公网 IP 用 `curl ifconfig.me` 查看");
  }
  process.exit(1);
}
