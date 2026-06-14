#!/usr/bin/env node
/**
 * 数字字体构建脚本（JetBrains Mono → 自托管 woff2 子集）
 * ───────────────────────────────────────────────────────────────────────
 * 背景（#294）：全站排版字体 Nunito 在「源头」就不含 `tnum`(等宽数字) 与
 * `zero`(斜杠零) 两个 OpenType 特性（fontkit 实测上游 Nunito[wght].ttf 证实），
 * 因此 73 处 `tabular-nums` 永久空操作、slashed-zero 物理不可行。
 *
 * 方案 A′：为「数字/编号场景」引入 JetBrains Mono——等宽天然列对齐 + `zero`
 * 特性跨平台保证斜杠零（区分 0/O）。本脚本从上游 variable TTF instance 出
 * 4 个权重，subset 到 ASCII + 常用财务/排版符号，保留特性，输出 woff2。
 *
 * 运行：node scripts/build-numeric-font.mjs
 * 依赖：subset-font（devDependency，harfbuzzjs wasm，无 native 编译）
 * 产物：src/app/fonts/jetbrains-mono-latin-{400,500,600,700}-normal.woff2
 *
 * 复现性：源字体按固定 tag 下载到本地缓存（.cache/），已存在则跳过下载。
 */
import subsetFont from "subset-font";
import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const FONTS_DIR = join(ROOT, "src/app/fonts");
const CACHE_DIR = join(ROOT, ".cache");

// 固定版本，保证可复现（JetBrains Mono 官方 release tag）
const JBMONO_VERSION = "v2.304";
const SRC_URL = `https://github.com/JetBrains/JetBrainsMono/raw/${JBMONO_VERSION}/fonts/variable/JetBrainsMono%5Bwght%5D.ttf`;
const SRC_CACHE = join(CACHE_DIR, `JetBrainsMono-${JBMONO_VERSION}-var.ttf`);

// 与 Nunito 已发布权重对齐（400/500/600/700），覆盖正文/中等/半粗/粗号数字
const WEIGHTS = [400, 500, 600, 700];

// subset 字符集：Basic Latin 可打印区（含 0-9 A-Z a-z 标点，覆盖订单号/编号/code）
// + 常用财务与排版符号（货币/乘除/破折号/引号）
function buildCharset() {
  let text = "";
  for (let c = 0x20; c <= 0x7e; c++) text += String.fromCodePoint(c);
  text += "¥€£$°×÷±—–…“”‘’·•№%‰";
  return text;
}

async function ensureSource() {
  if (existsSync(SRC_CACHE)) return readFileSync(SRC_CACHE);
  mkdirSync(CACHE_DIR, { recursive: true });
  console.log(`↓ 下载源字体 ${JBMONO_VERSION} …`);
  const res = await fetch(SRC_URL);
  if (!res.ok) throw new Error(`下载失败 ${res.status}: ${SRC_URL}`);
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(SRC_CACHE, buf);
  return buf;
}

async function main() {
  const src = await ensureSource();
  const text = buildCharset();
  mkdirSync(FONTS_DIR, { recursive: true });

  for (const wght of WEIGHTS) {
    const out = await subsetFont(src, text, {
      targetFormat: "woff2",
      variationAxes: { wght }, // instance 成静态权重
    });
    const file = join(FONTS_DIR, `jetbrains-mono-latin-${wght}-normal.woff2`);
    writeFileSync(file, out);
    console.log(`✓ ${file.replace(ROOT + "/", "")}  ${(out.length / 1024).toFixed(1)} KB`);
  }
  console.log("\n完成。请在 layout.tsx 用 next/font/local 注册这 4 个权重。");
}

main().catch((e) => {
  console.error("构建失败：", e.message);
  process.exit(1);
});
