// pre-commit 密钥扫描：只看【本次暂存的新增内容】，不碰存量历史（存量字面量留作历史噪音，见 lessons #259）。
// 两条规则：
//   A. 禁止把真凭据文件（.env*.local，非 .enc）加入提交。
//   B. 禁止硬编码明文密码（覆盖 fallback / 直接赋值 / fill 内联三类写法，见下方 DETECTORS）。
// 应急绕过：git commit --no-verify（仅在确认无密钥时）。
import { execSync } from "node:child_process";

const sh = (c) => execSync(c, { encoding: "utf8" });
const fail = [];

// ── 规则 A：暂存的真凭据文件 ──
const stagedFiles = sh("git diff --cached --name-only --diff-filter=ACM").split("\n").filter(Boolean);
for (const f of stagedFiles) {
  if (/(^|\/)\.env(\.[^./]+)?\.local$/.test(f)) {
    fail.push(`【真凭据文件入库】${f} —— .env*.local 含明文密钥，绝不可提交（应在 .gitignore 中）`);
  }
}

// ── 规则 B：硬编码明文密码（多写法）──
// 覆盖仓库实际出现的写法（lessons #260 教训 D）：① KEY = process.env.X ?? "明文"（fallback，旧 hook 漏检）
// ② KEY = "明文" / key: "明文"  ③ page.fill('..password..', "明文")（内联第二参数，旧 hook 漏检）。
// 豁免按【引号内的值】判定（占位/示例），而非「整行含安全词就豁免」——后者正是旧 hook 漏掉 ①③ 的根因
// （`?? "明文"` 行含 process.env、`fill('input[type=password]', "明文")` 行含选择器，都被整行豁免了）。
const KEY = "pass(word|wd)?|pwd|secret|api_?key|access_?token|auth_?token|secret_?key|credential";
const Q = "[`'\"]([^`'\"\\n]{4,})[`'\"]"; // 捕获组 = 引号内明文（≥4 字符）
const DETECTORS = [
  new RegExp(`(${KEY})\\w*\\s*=[^;\\n]*\\?\\?\\s*${Q}`, "i"), // ① ?? "明文" fallback
  new RegExp(`(${KEY})\\s*[:=]\\s*${Q}`, "i"),               // ② KEY = / key: "明文"
  new RegExp(`\\.fill\\([^)]*(password|passwd|pwd)[^,)]*,\\s*${Q}\\s*\\)`, "i"), // ③ fill('..pwd..', "明文")
];
// 判的是「引号内的值本身」是否占位/示例，而非整行
const PLACEHOLDER = /^(x{3,}|<.*>|\$\{.*|your[_-].*|change[_-]?me|placeholder.*|example.*|redacted|\.{3,}|test|dummy|fake|null|undefined|true|false)$/i;

let diff = "";
try { diff = sh("git diff --cached --unified=0 --diff-filter=ACM"); } catch { /* 无暂存 */ }
let curFile = "";
for (const line of diff.split("\n")) {
  if (line.startsWith("+++ b/")) { curFile = line.slice(6); continue; }
  if (!line.startsWith("+") || line.startsWith("+++")) continue;
  const added = line.slice(1);
  for (const re of DETECTORS) {
    const m = re.exec(added);
    if (m) {
      const val = (m[m.length - 1] || "").trim(); // 最后一个捕获组 = 引号内明文
      if (val && !PLACEHOLDER.test(val)) {
        fail.push(`【疑似硬编码密钥】${curFile}: ${added.trim().slice(0, 100)}`);
        break;
      }
    }
  }
}

if (fail.length) {
  console.error("\n🛑 pre-commit 密钥扫描拦截：\n");
  for (const f of fail) console.error("  • " + f);
  console.error("\n请改用环境变量 / gitignored .env.*.local（见 scripts/lib/test-creds.mjs）。");
  console.error("确认确实无密钥（误报）可用 `git commit --no-verify` 绕过。\n");
  process.exit(1);
}
