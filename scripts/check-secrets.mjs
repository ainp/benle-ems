// pre-commit 密钥扫描：只看【本次暂存的新增内容】，不碰存量历史（存量字面量留作历史噪音，见 lessons #259）。
// 两条规则，低误报：
//   A. 禁止把真凭据文件（.env*.local，非 .enc）加入提交。
//   B. 禁止新增行硬编码密码/密钥（password/secret/token/api_key = "明文"），排除 process.env / 选择器 / 模板占位。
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

// ── 规则 B：新增行硬编码密码/密钥 ──
// 匹配 key = "value(≥6)"；排除从 env 读取、UI 选择器、模板占位等明显非密钥场景
// 密钥词作为 LHS 标识符尾部即可命中（捕获 ADMIN_PASS / DB_PASSWORD / apiKey 等，含下划线）。
// 不收 bare key/token，避免 monkey/broken/tokenize 等误报；api_key/access_token 等显式组合仍收。
const SECRET_RE = /(password|passwd|pwd|pass|secret|api_?key|access_?token|auth_?token|secret_?key|credential)\s*[:=]\s*[`'"][^`'"\n]{6,}[`'"]/i;
const SAFE_RE = /(process\.env|import\.meta\.env|input\[type=|placeholder|\.example|<password>|xxx+|\$\{|REDACTED|your[_-]?password|example\.com)/i;

let diff = "";
try { diff = sh("git diff --cached --unified=0 --diff-filter=ACM -- '*.ts' '*.tsx' '*.js' '*.mjs' '*.cjs' '*.sh' '*.json' '*.yml' '*.yaml'"); } catch { /* 无匹配文件 */ }
let curFile = "";
for (const line of diff.split("\n")) {
  if (line.startsWith("+++ b/")) { curFile = line.slice(6); continue; }
  if (!line.startsWith("+") || line.startsWith("+++")) continue;
  const added = line.slice(1);
  if (SECRET_RE.test(added) && !SAFE_RE.test(added)) {
    fail.push(`【疑似硬编码密钥】${curFile}: ${added.trim().slice(0, 100)}`);
  }
}

if (fail.length) {
  console.error("\n🛑 pre-commit 密钥扫描拦截：\n");
  for (const f of fail) console.error("  • " + f);
  console.error("\n请改用环境变量 / gitignored .env.*.local（见 scripts/lib/test-creds.mjs）。");
  console.error("确认确实无密钥（误报）可用 `git commit --no-verify` 绕过。\n");
  process.exit(1);
}
