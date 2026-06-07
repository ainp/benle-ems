#!/usr/bin/env node
// admin 密码轮换器（dev / prod / both）——把 lessons #260 的临时手法固化为正式工具。
//
// 为什么需要它：泄漏的密码无法靠改文件/改 git 历史消除，只有【轮换】能让旧密码作废。
// 本脚本一条命令完成：生成强随机密码 → bcrypt 哈希 → 经 psql stdin 落库（避免 hash 中的 $
// 被 shell 展开损坏，lessons #260 教训 B）→ 自增 credentialVersion 强制旧会话重登 →
// 【独立核验副作用】bcrypt.compare(新密码, 回查 hash) + 版本号确实 +1（不信 stdout，教训 A）→
// 写入 gitignored .env.test.local（所有 verify/smoke 脚本的凭据单一来源）→ 可选 Playwright 真登录烟雾。
//
// 【停机级安全不变量】（Codex stop-gate）：DB 落库不可逆——一旦某环境落库，新密码就必须被保住，
// 绝不能因后续步骤（另一环境失败 / smoke 失败）而丢失，否则该环境 admin 永久锁死。为此：
//   ① 候选密码在【任何 DB 改动之前】先打印到终端（最终安全网，再怎么崩都看得到）；
//   ② 只要【任一环境落库并回验通过】，立即写 .env.test.local（不等全部成功）；
//   ③ smoke 失败 = 警告（DB 已正确落库），绝不丢弃密码；
//   ④ 落库后回验失败 / DB 状态未知 → 打印醒目恢复横幅（候选密码 + 受影响环境），不静默退出。
//
// 用法：
//   node scripts/rotate-admin-password.mjs --env both              # dev+prod 同步换成同一新密码（推荐）
//   node scripts/rotate-admin-password.mjs --env dev               # 仅 dev
//   node scripts/rotate-admin-password.mjs --env prod              # 仅 prod
//   node scripts/rotate-admin-password.mjs --env both --password '指定密码'
//   node scripts/rotate-admin-password.mjs --env prod --no-smoke   # 跳过浏览器登录烟雾（仅 DB 级核验）
//
// 设计取舍：dev 是 prod 完整镜像，两端 admin 密码历来一致，且 .env.test.local 只存单个
// ADMIN_PASS 供两端 verify 共用 → 默认 `--env both` 用【同一】新密码同时更新两库，再写一次凭据。
//
// 凭据安全：新密码只打印到终端 + 写入 0600 的 .env.test.local，绝不进 git（check-secrets.mjs 兜底）。
import { execSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import bcrypt from "bcryptjs";
import { smokeAdminLogin } from "./lib/playwright-login.mjs"; // 共享登录流程，与 verify 脚本同源（不漂移）

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENV_FILE = path.join(ROOT, ".env.test.local");

// ── 参数解析 ──
const argv = process.argv.slice(2);
const getOpt = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? (argv[i + 1] ?? "") : undefined;
};
const has = (name) => argv.includes(name);

const envArg = getOpt("--env");
const NO_SMOKE = has("--no-smoke");
let password = getOpt("--password");

if (!envArg || !["dev", "prod", "both"].includes(envArg)) {
  console.error("用法: node scripts/rotate-admin-password.mjs --env <dev|prod|both> [--password <明文>] [--no-smoke]");
  process.exit(2);
}
const targets = envArg === "both" ? ["dev", "prod"] : [envArg];

// ── 连接配置 ──
const VPS_HOST = process.env.VPS_HOST ?? "ems.ben-le.cn";
const VPS_USER = process.env.VPS_USER ?? "deploy";
const VPS_PORT = process.env.VPS_PORT ?? "22";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ENVCFG = {
  dev: { base: process.env.DEV_BASE ?? "http://localhost:20300", pgUser: "ems", pgDb: "ems", ssh: null },
  prod: { base: process.env.BASE ?? "https://ems.ben-le.cn", pgUser: process.env.PG_USER ?? "ems_prod", pgDb: process.env.PG_DB ?? "ems", ssh: `ssh -p ${VPS_PORT} ${VPS_USER}@${VPS_HOST}` },
};

// psql 读（SELECT 不含 $，走 -c + JSON.stringify 安全）
function psqlRead(env, sql) {
  const c = ENVCFG[env];
  const docker = `docker exec postgres-claude psql -U ${c.pgUser} -d ${c.pgDb} -t -A -c ${JSON.stringify(sql)}`;
  const cmd = c.ssh ? `${c.ssh} ${JSON.stringify(docker)}` : docker;
  return execSync(cmd, { encoding: "utf8" }).trim();
}

// psql 写（SQL 经 stdin 喂入，shell 永不解析 → hash 里的 $ 不被展开，lessons #260 教训 B）
function psqlExec(env, sql) {
  const c = ENVCFG[env];
  const docker = `docker exec -i postgres-claude psql -U ${c.pgUser} -d ${c.pgDb} -v ON_ERROR_STOP=1`;
  const cmd = c.ssh ? `${c.ssh} ${JSON.stringify(docker)}` : docker;
  return execSync(cmd, { encoding: "utf8", input: sql }).trim();
}

// ── 生成密码（24 字符 base64url，无空格/无 CJK，登录与 check-secrets 友好）──
function genPassword() {
  return randomBytes(18).toString("base64url"); // 18 字节 → 24 字符
}

// ── 写回 .env.test.local（保留其它 key 与注释头，ADMIN_PASS 原地替换/追加，0600）。幂等：写一次即可。
//    【绝不抛异常】：DB 落库后调用，若此处抛错会从 applyRotation 冒泡出去，对 --env both 造成
//    「dev 已轮换但 prod 未执行」的新半轮换并绕过恢复横幅（Codex stop-gate）。改为自吞异常返回布尔，
//    失败仅警告——后续环境会自然重试（envWritten 仍 false），全失败则由主流程降级处理并提示手动保存。──
let envWritten = false;
function persistPassword(pw) {
  if (envWritten) return true;
  try {
    const header = "# 验证/烟雾脚本登录凭据（gitignored，绝不提交）。prod admin 密码轮换后存于此。";
    let lines = [];
    if (fs.existsSync(ENV_FILE)) {
      lines = fs.readFileSync(ENV_FILE, "utf8").split("\n");
      const idx = lines.findIndex((l) => /^\s*ADMIN_PASS\s*=/.test(l));
      if (idx >= 0) lines[idx] = `ADMIN_PASS=${pw}`;
      else lines.push(`ADMIN_PASS=${pw}`);
    } else {
      lines = [header, `ADMIN_PASS=${pw}`];
    }
    fs.writeFileSync(ENV_FILE, lines.join("\n").replace(/\n*$/, "\n"), { mode: 0o600 });
    fs.chmodSync(ENV_FILE, 0o600); // 已存在文件也强制收紧权限
    envWritten = true;
    console.log(`   💾 已写入 ${ENV_FILE}（0600，gitignored）`);
    return true;
  } catch (e) {
    console.warn(`   ⚠️ 写入 ${ENV_FILE} 失败：${e.message}（DB 已正确落库；末尾会提示手动保存，不影响新密码生效）`);
    return false;
  }
}

// ── 阶段 1：只读预检单个环境（验证连通性 + admin 账号存在，绝不改动任何数据）。
//    返回 {env, ok, beforeVer, error}。所有目标预检全过后，阶段 2 才落库——把「某环境从头不可达」
//    这个最常见失败挡在任何改动之前，消除可避免的半轮换（Codex stop-gate）。──
async function precheck(env) {
  try {
    const beforeRow = psqlRead(env, `SELECT "credentialVersion" FROM users WHERE username = '${ADMIN_USER}' AND "deletedAt" IS NULL LIMIT 1`);
    if (!beforeRow) return { env, ok: false, error: `找不到 username='${ADMIN_USER}' 的有效账号` };
    return { env, ok: true, beforeVer: parseInt(beforeRow, 10) };
  } catch (e) {
    return { env, ok: false, error: `连接/读取失败：${e.message}` };
  }
}

// ── 阶段 2：对单个环境落库轮换（beforeVer 来自预检）。返回 {env, mutated, verified, smoke}。
//    mutated 可为 true/false/"unknown"。──
async function applyRotation(env, pw, hash, beforeVer) {
  console.log(`\n▶ [${env}] 落库轮换 admin 密码 …`);
  const r = { env, mutated: false, verified: false, smoke: "skip" };

  // 1) 落库（point of no return）。命令异常不立即下结论——以步骤 2 回读 DB 实际状态为准。
  try {
    psqlExec(env, `UPDATE users SET "passwordHash" = '${hash}', "credentialVersion" = "credentialVersion" + 1, "updatedAt" = NOW() WHERE username = '${ADMIN_USER}' AND "deletedAt" IS NULL;`);
  } catch (e) {
    console.error(`   ⚠️ [${env}] 落库命令异常：${e.message} —— 回读 DB 判定真实状态…`);
  }

  // 2) 独立回读判定真实状态（不信 stdout/命令退出码，lessons #260 教训 A）
  let afterHash, afterVer;
  try {
    afterHash = psqlRead(env, `SELECT "passwordHash" FROM users WHERE username = '${ADMIN_USER}' AND "deletedAt" IS NULL LIMIT 1`);
    afterVer = parseInt(psqlRead(env, `SELECT "credentialVersion" FROM users WHERE username = '${ADMIN_USER}' AND "deletedAt" IS NULL LIMIT 1`), 10);
  } catch (e) {
    // 回读都失败：DB 可能已改也可能没改，状态未知 → 视作 mutated=unknown，触发恢复横幅
    console.error(`   ❌ [${env}] 落库后回读失败，DB 状态未知：${e.message}`);
    r.mutated = "unknown";
    return r;
  }

  const newMatches = await bcrypt.compare(pw, afterHash);
  r.mutated = newMatches || afterVer !== beforeVer; // hash 已是新密码 或 版本号变了 → 确已改动
  r.verified = newMatches && afterVer === beforeVer + 1;

  if (!r.verified) {
    console.error(`   ❌ [${env}] 回验未通过（新密码匹配=${newMatches}，credentialVersion ${beforeVer}→${afterVer}）`);
    return r; // 由主流程据 mutated 决定是否打恢复横幅
  }
  console.log(`   ✓ [${env}] DB 落库 + bcrypt 回验通过；credentialVersion ${beforeVer}→${afterVer}（旧会话已强制重登）`);

  // 3) 回验通过 = DB 已是新密码的事实 → 立即持久化，绝不等其它环境（停机级不变量 ②）
  persistPassword(pw);

  // 4) 可选烟雾：复用 verify 脚本同源的 smokeAdminLogin（不漂移）。失败仅警告，绝不丢弃已落库的新密码（不变量 ③）。
  if (NO_SMOKE) { console.log(`   ↷ [${env}] --no-smoke：跳过浏览器登录烟雾`); r.smoke = "skip"; return r; }
  try {
    const res = await smokeAdminLogin({ base: ENVCFG[env].base, password: pw });
    if (res.skipped) { console.warn(`   ⚠️ [${env}] 未装 playwright，跳过登录烟雾（DB 级核验已通过）`); r.smoke = "skip"; return r; }
    r.smoke = res.ok ? "ok" : "warn";
    if (res.ok) console.log(`   ✓ [${env}] 登录烟雾通过：${ENVCFG[env].base} 新密码可正常登录`);
    else console.warn(`   ⚠️ [${env}] 登录烟雾未通过（HTTP ${res.status}；但 DB 密码已正确落库并回验，可能是服务未运行/网络问题，不影响新密码生效）`);
  } catch (e) {
    r.smoke = "warn";
    console.warn(`   ⚠️ [${env}] 登录烟雾异常：${e.message}（DB 密码已正确落库，不影响新密码生效）`);
  }
  return r;
}

// 醒目恢复横幅：任何环境已落库/状态未知，但整体未干净成功时调用——确保操作者拿到候选密码不丢失。
function recoveryBanner(pw, results) {
  const touched = results.filter((r) => r.mutated === true || r.mutated === "unknown");
  console.error("\n🚨🚨 停机风险提示 🚨🚨");
  console.error("以下环境的 DB 可能已被改成【下面这个候选密码】（旧密码已失效），请务必用它登录/恢复：");
  console.error("┌────────────────────────────────────────────");
  console.error(`│  ${pw}`);
  console.error("└────────────────────────────────────────────");
  for (const r of touched) {
    const state = r.mutated === "unknown" ? "状态未知（回读失败，请人工核查 DB）" : (r.verified ? "已落库+回验通过" : "已落库但回验异常（请人工核查）");
    console.error(`   • ${r.env}: ${state}`);
  }
  console.error(envWritten ? `已写入 ${ENV_FILE}（可据此恢复）。` : `⚠️ 未写入 ${ENV_FILE} —— 请立刻手动保存上面的候选密码！`);
  console.error("收敛建议：对未成功的环境用 `--password '<上面的候选密码>'` 重跑本脚本，使两端一致。\n");
}

// ── 主流程 ──
(async () => {
  if (password && password.length < 8) { console.error("❌ --password 至少 8 字符"); process.exit(2); }
  const generated = !password;
  if (generated) password = genPassword();
  const hash = bcrypt.hashSync(password, 12); // $2a$12$ 与系统一致

  console.log(`🔐 目标环境: ${targets.join(" + ")}（同一新密码）`);
  // 不变量 ①：任何 DB 改动【之前】先把候选密码打印出来——最终安全网，后续再崩也不会丢。
  console.log("候选新密码（落库前预先公示，请暂记；成功后下方会再次确认）：");
  console.log("┌────────────────────────────────────────────");
  console.log(`│  ${password}`);
  console.log("└────────────────────────────────────────────");

  // ── 阶段 1：只读预检【全部】目标环境。任一失败 → 零改动中止，绝无半轮换（消除可避免半轮换）。──
  console.log("\n阶段 1/2：预检全部目标环境（只读，未改动任何数据）…");
  const prechecks = [];
  for (const env of targets) {
    const pc = await precheck(env);
    prechecks.push(pc);
    console.log(pc.ok ? `   ✓ [${env}] 预检通过（credentialVersion=${pc.beforeVer}）` : `   ❌ [${env}] 预检失败：${pc.error}`);
  }
  if (!prechecks.every((p) => p.ok)) {
    console.error("\n🛑 预检未全部通过，【未改动任何环境的 DB】（旧密码仍有效，无半轮换）。修复后重试即可。");
    process.exit(1);
  }

  // ── 阶段 2：全部预检通过，此时才逐个落库。仍保留 fail-fast 覆盖「预检后到落库间」的瞬时故障（TOCTOU）。──
  console.log("\n阶段 2/2：落库轮换…");
  const results = [];
  for (const env of targets) {
    const beforeVer = prechecks.find((p) => p.env === env).beforeVer;
    const r = await applyRotation(env, password, hash, beforeVer);
    results.push(r);
    if (!r.verified) break;
  }

  const attemptedAll = results.length === targets.length;
  const allClean = attemptedAll && results.every((r) => r.verified);
  const anyTouched = results.some((r) => r.mutated === true || r.mutated === "unknown");

  if (!allClean) {
    const skipped = targets.slice(results.length); // 因 fail-fast 未尝试的后续环境（预检后才失败的窗口）
    if (skipped.length) console.error(`\n⏭  因前序环境落库失败，已跳过：${skipped.join(", ")}（fail-fast，避免半轮换/两端发散）`);
    // 阶段 2 已开始改 DB，只要有环境被改动/状态未知，就打恢复横幅确保密码不丢
    if (anyTouched) recoveryBanner(password, results);
    else console.error("\n🛑 落库阶段未改动 DB，旧密码仍有效，无需恢复。失败明细见上。");
    process.exit(1);
  }

  // 全部 DB 干净成功。凭据文件正常情况下已在首个 verified 环境写入；若一直写不上 → 最后再试一次。
  if (!envWritten) persistPassword(password);
  // 降级成功：DB 全部轮换正确，但 .env.test.local 始终写入失败 → 绝不静默，醒目提示手动保存（verify 脚本依赖它）。
  if (!envWritten) {
    console.error("\n🚨 DB 已全部成功轮换，但 .env.test.local 始终写入失败！请【手动】保存新密码（旧密码已失效）：");
    console.error("┌────────────────────────────────────────────");
    console.error(`│  ${password}`);
    console.error("└────────────────────────────────────────────");
    console.error(`手动写入 ${ENV_FILE}：  ADMIN_PASS=${password}`);
    console.error("并存入 Google 密码管理器。verify/smoke 脚本依赖此文件。\n");
    process.exit(1);
  }
  const anySmokeWarn = results.some((r) => r.smoke === "warn");

  console.log("\n✅ 轮换完成。新 admin 密码：");
  console.log("┌────────────────────────────────────────────");
  console.log(`│  ${password}`);
  console.log("└────────────────────────────────────────────");
  console.log(`已写入 ${ENV_FILE}（0600，gitignored）。`);
  if (anySmokeWarn) console.log("⚠️ 注意：部分环境登录烟雾未通过（DB 密码已正确落库，建议手动确认服务可登录）。");
  console.log("⚠️ 请立刻把它存进 Google 密码管理器 —— 该文件仅在本机，换机/误删只能再次轮换。");
})().catch((e) => { console.error("\n🛑 轮换异常：", e.message); process.exit(1); });
