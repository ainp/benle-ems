import { adminPass } from "./lib/test-creds.mjs";
/**
 * Prod smoke：离职「0 业务依赖用户」空接收人 FK 修复（users_successorUserId_fkey）
 *
 * 安全：仅操作临时建的 txfixprod- 测试用户，绝不碰真实迁移用户（赖逸阳 Nick 等）。
 *   建用户/回读/清理全部走 scripts/migrate-legacy/lib/psql.sh prod（ssh+docker），
 *   离职动作走 Playwright 登录 prod 域名打 API。
 *
 * 断言：直打崩溃载荷 {action:"offboard", mode:"single", toUserId:""} → 退化 disable_only 成功，
 *   successorUserId IS NULL（无 FK）。
 *
 * 跑法：npx tsx scripts/verify-offboard-empty-successor-prod.mjs
 */
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();
const PSQL = "scripts/migrate-legacy/lib/psql.sh";

const ID = "txfixprodsmoke0000000001";
const HASH = "$2a$10$dS9HG8qB5R11OfF.BJnoB.3NyZ.5p/Ng8DlOzDRliqg15PnkXk2D."; // Test123456
const ROLE = "cmpxqpckz0003oq7qw8nkz4sa";
const CAMPUS = "cmpxqx6o40002xradwyjeyhun";
const ORG = "cmpxqpckp0000oq7qg9bhzce7";

let pass = 0, failed = 0;
const ok = (m) => { console.log(`✅ ${m}`); pass++; };
const fail = (m) => { console.log(`❌ ${m}`); failed++; };

function sql(text) {
  return execFileSync("bash", [PSQL, "prod", "-c", text], { encoding: "utf8" });
}

function cleanup() {
  sql(`UPDATE users SET "successorUserId"=NULL WHERE id='${ID}';`);
  sql(`DELETE FROM user_transfers WHERE "fromUserId"='${ID}' OR "operatorId"='${ID}';`);
  sql(`DELETE FROM user_roles WHERE "userId"='${ID}';`);
  sql(`DELETE FROM user_campuses WHERE "userId"='${ID}';`);
  sql(`DELETE FROM user_organizations WHERE "userId"='${ID}';`);
  sql(`DELETE FROM users WHERE id='${ID}';`);
}

async function main() {
  cleanup(); // 清残留
  // 建临时 0 依赖用户（id 固定、tag 明确）
  sql(
    `INSERT INTO users (id, username, nickname, "passwordHash", status, "createdAt", "updatedAt") ` +
      `VALUES ('${ID}','txfixprod-smoke','离职prod冒烟','${HASH}',1,now(),now());`,
  );
  sql(`INSERT INTO user_roles (id, "userId", "roleId") VALUES ('${ID}r','${ID}','${ROLE}');`);
  sql(`INSERT INTO user_campuses (id, "userId", "campusId") VALUES ('${ID}c','${ID}','${CAMPUS}');`);
  console.log("ℹ 已建 prod 临时 0 依赖用户 txfixprod-smoke");

  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

  const resp = await page.evaluate(
    async (id) => {
      const r = await fetch(`/api/users/${id}/transfer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "offboard", mode: "single", toUserId: "" }),
      });
      return { status: r.status, json: await r.json().catch(() => null) };
    },
    ID,
  );
  await browser.close();

  const row = sql(
    `SELECT status, (CASE WHEN "deletedAt" IS NULL THEN 'null' ELSE 'set' END) AS del, ` +
      `(CASE WHEN "successorUserId" IS NULL THEN 'NULL' ELSE "successorUserId" END) AS succ ` +
      `FROM users WHERE id='${ID}';`,
  );
  const delSet = /\bset\b/.test(row);
  const succNull = /\bNULL\b/.test(row) && !/txfix|''/.test(row);
  const status0 = /^\s*0\b/m.test(row);

  if (resp.json?.success && delSet && succNull && status0) {
    ok(`prod 崩溃载荷 {single,toUserId:""} 退化成功：status=0 + deletedAt 已设 + successorUserId=NULL（无 FK）`);
  } else {
    fail(`prod 失败 resp=${JSON.stringify(resp.json)} row=${row.replace(/\s+/g, " ").trim()}`);
  }

  cleanup();
  const after = sql(`SELECT count(*) FROM users WHERE id='${ID}';`);
  /\b0\b/.test(after) ? ok("prod 临时用户已清理") : fail(`prod 清理失败 after=${after}`);

  console.log(`\n=== ${pass} 通过 / ${failed} 失败 ===`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  try { cleanup(); } catch {}
  process.exit(1);
});
