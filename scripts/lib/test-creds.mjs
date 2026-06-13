// 验证/烟雾脚本登录凭据的【单一来源】——绝不硬编码密码。
// 取值优先级：① process.env.ADMIN_PASS（CI / 临时覆盖）② process.env.PROD_ADMIN_PASS
//（兼容旧 prod 脚本/CI 的运行方式）③ 项目根 gitignored .env.test.local 的 ADMIN_PASS。
// 都没有则报错退出并给获取指引。新脚本一律 import 此 helper，不要再写 `?? "明文密码"`。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function readEnvTestLocal() {
  const f = path.join(ROOT, ".env.test.local");
  if (!fs.existsSync(f)) return {};
  const out = {};
  for (const raw of fs.readFileSync(f, "utf8").split("\n")) {
    if (raw.trim().startsWith("#")) continue;
    const m = raw.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}

/** 取一个 env key（先 process.env，后 .env.test.local），缺失则报错退出 */
export function cred(key) {
  const v = process.env[key] || readEnvTestLocal()[key];
  if (!v) {
    console.error(`❌ 缺少凭据 ${key}：设 ${key} 环境变量，或在项目根创建 gitignored .env.test.local（含 ${key}=...）`);
    console.error("   模板见 .env.test.local.example。绝不把密码硬编码进脚本。");
    process.exit(2);
  }
  return v;
}

/**
 * admin 登录密码（最常用）。取值优先级：
 * ① ADMIN_PASS（canonical，CI/临时覆盖）② PROD_ADMIN_PASS（兼容旧 prod 脚本/CI）
 * ③ .env.test.local 的 ADMIN_PASS。都没有则报错退出。
 * 注：dev 与 prod 共用同一 admin 密码（dev 为 prod 完整镜像），故三处同源。
 */
export const adminPass = () => {
  const v =
    process.env.ADMIN_PASS ||
    process.env.PROD_ADMIN_PASS ||
    readEnvTestLocal().ADMIN_PASS;
  if (!v) {
    console.error(
      "❌ 缺少 admin 凭据：设 ADMIN_PASS（或兼容键 PROD_ADMIN_PASS）环境变量，" +
        "或在项目根 gitignored .env.test.local 配置 ADMIN_PASS=...。"
    );
    console.error("   模板见 .env.test.local.example。绝不把密码硬编码进脚本。");
    process.exit(2);
  }
  return v;
};
