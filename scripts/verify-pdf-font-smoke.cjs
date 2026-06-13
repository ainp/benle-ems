// 合同 PDF 字体回归 smoke：复现 agreement-pdf.service.ts 的崩溃点，验证 PDFKit 能用
// public/fonts/NotoSansSC-Regular.ttf 嵌入中文生成非空 %PDF。防止该字体被再次误删（Codex 复审教训）。
// 跑法（容器内）：
//   dev : docker exec app-claude node /app/scripts/verify-pdf-font-smoke.cjs
//   prod: /usr/bin/ssh ... "docker exec app-claude node /app/scripts/verify-pdf-font-smoke.cjs"
const fs = require("fs");
const path = require("path");
const PDFDocument = require("pdfkit");

// 对齐 agreement-pdf.service.ts getFontPath() 的候选 + standalone 兜底
const candidates = [
  path.join(process.cwd(), "public/fonts/NotoSansSC-Regular.ttf"),
  path.join(process.cwd(), "../public/fonts/NotoSansSC-Regular.ttf"),
  "/app/public/fonts/NotoSansSC-Regular.ttf",
  "/app/.next/standalone/public/fonts/NotoSansSC-Regular.ttf",
];
const fontPath = candidates.find((p) => fs.existsSync(p));
if (!fontPath) {
  console.error("❌ 合同 PDF 字体源缺失，候选全不存在：\n  " + candidates.join("\n  "));
  process.exit(1);
}
console.log(`ℹ 字体源：${fontPath} (${Math.round(fs.statSync(fontPath).size / 1024 / 1024)}MB)`);

const doc = new PDFDocument({ size: "A4", margin: 0, font: fontPath }); // ← 崩溃点：构造即传 font，文件缺失则 throw
const chunks = [];
doc.on("data", (c) => chunks.push(c));
doc.on("error", (e) => { console.error("❌ PDFKit error: " + e.message); process.exit(1); });
doc.on("end", () => {
  const buf = Buffer.concat(chunks);
  if (buf.length > 2000 && buf.slice(0, 5).toString() === "%PDF-") {
    console.log(`✅ 合同 PDF 字体回归通过：中文嵌入生成 %PDF（${buf.length} bytes）`);
    process.exit(0);
  }
  console.error(`❌ PDF 输出异常 bytes=${buf.length} head=${buf.slice(0, 8).toString("hex")}`);
  process.exit(1);
});
doc.registerFont("CN", fontPath);
doc.font("CN").fontSize(18).text("合同字体回归：学员张三 课程戏剧表演 应付 ¥1,234.50 鑫淼焱垚（生僻字覆盖）");
doc.end();
