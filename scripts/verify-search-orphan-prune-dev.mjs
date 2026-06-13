#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// 验证 full reindex 权威重建 — 孤儿清理 + 零空窗 + 安全阀（dev）
//
// 覆盖：
//   1. 植入一个 DB 不存在的孤儿文档进 students 索引。
//   2. 触发 POST /api/admin/search/init（runWithRlsBypass 全量重建）。
//   3. 断言：孤儿被清除（404）+ 真实学员仍在 + 索引总数收敛（非 0、不被误清）。
//   4. 旁证安全阀 B：重建后 students 总数应等于 DB 在册数（de-bloat）。
//
// 用法：
//   BASE=http://localhost:20300 MEILI_URL=http://localhost:20700 MEILI_KEY=ems_meili_dev_key \
//   ADMIN_USER=admin ADMIN_PASS=abc123abc node scripts/verify-search-orphan-prune-dev.mjs

import { chromium } from "playwright";
import { MeiliSearch } from "meilisearch";

const BASE = process.env.BASE ?? "http://localhost:20300";
const MEILI_URL = process.env.MEILI_URL ?? "http://localhost:20700";
const MEILI_KEY = process.env.MEILI_KEY ?? "ems_meili_dev_key";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ORPHAN_ID = "__orphan_prune_probe__";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const meili = new MeiliSearch({ host: MEILI_URL, apiKey: MEILI_KEY });
const students = meili.index("students");

async function studentsTotal() {
  const r = await students.getDocuments({ fields: ["id"], limit: 1 });
  return r.total;
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
const page = await ctx.newPage();

try {
  // ===== 0. 记录基线 + 取一个真实学员 id 作存活对照 =====
  const totalBefore = await studentsTotal();
  const realSample = await students.getDocuments({ fields: ["id", "name"], limit: 1 });
  const realDoc = realSample.results[0];
  if (!realDoc) { fail("students 索引为空，无法验证（请先 reindex 一次）"); throw new Error("empty index"); }
  ok(`基线 students 索引现存 ${totalBefore} 条；存活对照 id=${realDoc.id}`);

  // ===== 1. 植入孤儿文档 =====
  const t = await students.addDocuments([{ id: ORPHAN_ID, name: "孤儿探针ZZZ", mobile: "00000000000" }], { primaryKey: "id" });
  await meili.tasks.waitForTask(t.taskUid);
  const planted = await students.getDocument(ORPHAN_ID).catch(() => null);
  if (planted) ok(`孤儿文档已植入（id=${ORPHAN_ID}）`);
  else { fail("孤儿植入失败"); throw new Error("plant failed"); }

  // ===== 2. 登录 + 触发权威全量重建 =====
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.toString().includes("/login"), { timeout: 20000 });
  ok(`super_admin 登录成功 @ ${BASE}`);

  const resp = await ctx.request.post(`${BASE}/api/admin/search/init`, { timeout: 300000 });
  const j = await resp.json().catch(() => null);
  if (resp.ok()) ok(`全量重建完成：${JSON.stringify(j?.data ?? j)}`);
  else { fail(`重建失败 ${resp.status()} ${JSON.stringify(j)}`); throw new Error("reindex failed"); }

  // Meili 任务异步（init 返回仅代表入队），轮询等孤儿删除任务真正落盘
  let afterOrphan = "pending";
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    afterOrphan = await students.getDocument(ORPHAN_ID).catch(() => null);
    if (!afterOrphan) break;
    await sleep(2000);
  }

  // ===== 3. 断言孤儿已清 =====
  if (!afterOrphan) ok("孤儿文档已被清除（404）—— 权威重建生效");
  else fail("孤儿文档 60s 内仍残留 —— prune 未生效");

  // ===== 4. 断言真实学员仍在（零空窗 + 不误删）=====
  const afterReal = await students.getDocument(realDoc.id).catch(() => null);
  if (afterReal) ok(`真实学员 ${realDoc.id} 仍在索引 —— 未误删存量`);
  else fail(`真实学员 ${realDoc.id} 丢失 —— 误删存量！`);

  // ===== 5. 断言索引收敛（非 0；若 dev 之前 bloat 则应下降到 DB 在册数）=====
  const totalAfter = await studentsTotal();
  if (totalAfter > 0) ok(`重建后 students 索引 ${totalAfter} 条（非空）`);
  else fail("重建后索引为 0 —— 疑似被误清");
  if (totalAfter <= totalBefore) ok(`索引收敛：${totalBefore} → ${totalAfter}（孤儿已剔除，无膨胀）`);
  else fail(`索引反而增大 ${totalBefore} → ${totalAfter} —— 异常`);
} catch (e) {
  fail(`异常: ${e?.message ?? e}`);
} finally {
  // 兜底清理：万一 prune 没删掉，手动删孤儿避免污染
  await students.deleteDocument(ORPHAN_ID).catch(() => {});
  await browser.close();
}
