// pre-commit 密钥扫描：只看【本次暂存的新增内容】，不碰存量历史（lessons #259/#260）。
// 规则 A：禁止把真凭据文件（.env*.local，非 .enc）加入提交。
// 规则 B：禁止硬编码明文密码。基于「对仓库现有 314 行 abc123* 的覆盖率实测」补全真实写法
//   （lessons #260 教训 D/E）：① KEY 赋值/?? 兜底/三元 含明文 ② password 选择器/标签同行 fill 明文
//   ③ login/signIn/authenticate 等辅助函数的引号明文实参 ④ hash()/bcrypt 传明文 ⑤ 已轮换死密码字面量兜底。
//   明文「值」用 token 化字符集（无空格/无 CJK）判定 + 占位豁免，避免 UI 标签/中文文案误报。
// 应急绕过：git commit --no-verify（仅在确认无密钥时）。
import { execSync } from "node:child_process";

const sh = (c) => execSync(c, { encoding: "utf8" });
const fail = [];

// ── 规则 A：暂存的真凭据文件 ──
for (const f of sh("git diff --cached --name-only --diff-filter=ACM").split("\n").filter(Boolean)) {
  if (/(^|\/)\.env(\.[^./]+)?\.local$/.test(f)) {
    fail.push(`【真凭据文件入库】${f} —— .env*.local 含明文密钥，绝不可提交`);
  }
}

// ── 规则 B：硬编码明文密码 ──
// 思路（lessons #260 教训 E/F）：先判「这行是不是密钥上下文」（CTX），再扫该行【所有】引号 token 字面量，
// 任一非占位即拦。比「单 detector 一次捕获」稳——后者会被多字面量行（如 login(page,"user","pw")）的
// 第一个 token（用户名）带偏而漏掉真正的密码，也不依赖选择器/fill 的语序。
const KEY = "pass(word|wd)?|pwd|secret|api_?key|access_?token|auth_?token|secret_?key|credential";
const CTX = [
  new RegExp(`(${KEY})\\w*\\s*[:=]`, "i"),                            // KEY 赋值/对象键/默认参数
  /\b(login|sign_?in|authenticate|log_?in_?as|do_?login)\w*\(/i,      // 登录辅助函数调用
  /\b(hash|hash_?sync|bcrypt)\w*\s*\(/i,                              // hash()/bcrypt
  /(type=\W{0,2}password|name=\W{0,2}password|密码)/i,                // 密码字段选择器/标签（含中文“密码”）
];
// token 化字面量：'/" 引号包裹、≥6 字符、字符集=字母数字+常见密码符号。首字符【允许符号】——强密码常以
// !@#$%^&* 等开头（旧版强制首字符字母数字，漏掉 "!Secret123" 这类，Codex 第十轮）；纯符号串（如 "------"）
// 由下方「须含 ≥1 字母数字」过滤。不含 backtick：避免 markdown/注释内联代码 `a.b.c` 误报。
const TOKEN = /['"]([A-Za-z0-9._\-!@#$%^&*+=/]{6,})['"]/g;
// 占位/非密码字面量豁免（带 /i：TEST/Admin 等需大小写不敏感）。豁免【刻意收窄】，避免漏真密码：
//   • DOM 属性值（type="password" 等选择器里的 password）不靠值豁免，而靠【位置】跳过（见下方 token 循环），
//     这样把弱口令直接赋给 secret 变量这类真硬编码不会被放行。
const PLACEHOLDER = /^(x{3,}|<.*>|\$\{.*|your[_-].*|change[_-]?me|replace[_-]?me|placeholder.*|example.*|redacted|\.{3,}|test|dummy|fake|null|undefined|true|false|admin|sales_\d+|test_\w+|input\b.*|base64url|base64|utf-?8|hex|ascii|binary|latin1)$/i;
// CLI 长选项 kebab 名如 --password / --no-smoke。【大小写敏感】（独立于 PLACEHOLDER 的 /i）：必须双破折号 +
// 纯【小写】字母/连字符。带数字/大写/符号者（真实强密码特征，如 --Ab3xy / --SecretPass）不豁免，仍会被拦。
// 仅形状还不够——纯小写 --supersecret 形如 flag 却可能是硬编码密钥（Codex stop-gate）。故再加【位置】条件：
// 只有当该字面量紧跟在【显式 flag getter】（语义无歧义、取 flag 名字面量）之后才豁免；赋值/属性值/密钥 sink
// （hash(/login(）/ 通用方法（foo.includes(）/ 任意对象的 .argv 成员 等位置一律不豁免，仍按密钥拦截。
//   不认 argv.includes(/argv.indexOf(——本仓 argv 调用全传变量不传字面量，该豁免用不到却扩大攻击面（Codex stop-gate）。
const CLI_FLAG = /^--[a-z][a-z-]*$/;
const FLAG_GETTER_BEFORE = /(?:get_?opt|get_?arg|get_?option|get_?flag|has_?flag)\s*\(\s*$/i;
// DOM 属性名：紧跟在 token 左引号前的这些属性（type="password" / name="..." 等）是字段标识，非密钥 → 跳过。
const DOM_ATTR_BEFORE = /(?:type|name|id|class|placeholder|role|for|aria-[\w-]+|data-[\w-]+)\s*=\s*$/i;
// 已轮换死密码：任何写法/注释出现即拦（防 copy 旧脚本）。拼接构造，避免本文件源码出现连续字面量而自拦。
const DEAD_LITERALS = [new RegExp("abc" + "123abc")];

let diff = "";
try { diff = sh("git diff --cached --unified=0 --diff-filter=ACM"); } catch { /* 无暂存 */ }
let curFile = "";
for (const line of diff.split("\n")) {
  if (line.startsWith("+++ b/")) { curFile = line.slice(6); continue; }
  if (!line.startsWith("+") || line.startsWith("+++")) continue;
  const added = line.slice(1);
  // ⑤ 死密码字面量兜底
  if (DEAD_LITERALS.some((re) => re.test(added))) {
    fail.push(`【已轮换死密码字面量】${curFile}: ${added.trim().slice(0, 100)}`);
    continue;
  }
  // 上下文判定 → 扫全行 token，任一非占位即拦
  if (CTX.some((re) => re.test(added))) {
    TOKEN.lastIndex = 0;
    let m;
    while ((m = TOKEN.exec(added)) !== null) {
      const val = m[1].trim();
      const before = added.slice(0, m.index); // 该字面量左引号之前的内容（用于位置判定）
      // 位置豁免①：左引号前紧跟 DOM 属性名（type="password" 等）→ 是字段标识不是密钥，跳过。
      // 用位置而非值，避免误伤把弱口令直接赋给 secret 变量这类真硬编码（Codex stop-gate）。
      if (DOM_ATTR_BEFORE.test(before)) continue;
      // 位置豁免②：纯小写 kebab【且】紧跟显式 flag getter（getOpt( 等）→ CLI flag 名。
      // 纯小写 --串在赋值/sink/通用方法/argv 成员等其它位置不豁免，仍拦。
      if (CLI_FLAG.test(val) && FLAG_GETTER_BEFORE.test(before)) continue;
      // 值豁免：纯 shell/JS 变量引用（$VAR / ${VAR}）是运行时从环境取值，非硬编码字面量 → 豁免。
      // 收窄到「整个 token 即一个变量引用」；混合串（如 pass$VAR）不匹配，仍按密钥拦截。
      if (/^\$\{?\w+\}?$/.test(val)) continue;
      // 须含 ≥1 字母数字（排除 "------" / "======" 等纯符号分隔线/装饰）
      if (val && /[A-Za-z0-9]/.test(val) && !PLACEHOLDER.test(val)) {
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
