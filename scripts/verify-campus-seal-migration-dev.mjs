// 校区合同章迁移收编七牛 — dev 端到端验证
//
// 覆盖：
//  1. dry-run 探测：scanned=候选数，全部 reachable（含中文文件名 URL 百分号编码路径）
//  2. 实际迁移：migrated=候选数，contractSealUrl 全部改写为 /api/file/{key}
//  3. /api/file/{key} 同源代理 200 + image Content-Type（等价覆盖 PDF 分支 signPrivateUrl→fetch 链路）
//  4. DB 终态：http 外链清零
//  5. 幂等重跑：scanned=0
//
// 用法：node scripts/verify-campus-seal-migration-dev.mjs
import { chromium } from "playwright";
import { loginAs } from "./lib/playwright-login.mjs";
import { execSync } from "child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";
let pass = 0, fail = 0;
function check(name, ok, detail = "") {
  if (ok) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name} ${detail}`); }
}

function devSql(sql) {
  return execSync(
    `docker exec -i postgres-claude psql -U ems -d ems -tA -c ${JSON.stringify(sql)}`,
    { encoding: "utf8" },
  ).trim();
}

const browser = await chromium.launch({ headless: true });
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await loginAs(page, { base: BASE });

  const before = Number(devSql(`SELECT count(*) FROM campuses WHERE "contractSealUrl" LIKE 'http%'`));
  console.log(`\n[0] 迁移前外链公章数：${before}`);
  check("存在待迁移外链", before > 0, `count=${before}`);

  // 1. dry-run
  console.log("\n[1] dry-run 探测");
  const dryRes = await page.request.post(`${BASE}/api/admin/migrate-campus-seals`, { data: {} });
  check("dry-run HTTP 200", dryRes.status() === 200, `got ${dryRes.status()}`);
  const dry = (await dryRes.json()).data;
  check("dryRun=true 默认", dry?.dryRun === true);
  check(`scanned=${before}`, dry?.scanned === before, JSON.stringify(dry?.results?.slice(0, 2)));
  const unreachable = (dry?.results ?? []).filter((r) => r.status !== "reachable");
  check("全部 reachable（含中文文件名）", unreachable.length === 0, JSON.stringify(unreachable));
  check("dry-run 未写库", Number(devSql(`SELECT count(*) FROM campuses WHERE "contractSealUrl" LIKE 'http%'`)) === before);

  // 2. 实际迁移
  console.log("\n[2] 实际迁移 dryRun=false");
  const execRes = await page.request.post(`${BASE}/api/admin/migrate-campus-seals`, { data: { dryRun: false } });
  check("execute HTTP 200", execRes.status() === 200, `got ${execRes.status()}`);
  const ex = (await execRes.json()).data;
  check(`migrated=${before}`, ex?.migrated === before, JSON.stringify(ex?.results?.filter((r) => r.status !== "ok")));
  const allApiFile = (ex?.results ?? []).every((r) => r.status === "ok" && r.newUrl?.startsWith("/api/file/system/seals/"));
  check("newUrl 全部 /api/file/system/seals/ 前缀", allApiFile);

  // 3. 代理可达（取第一条迁移结果；同链路 = PDF 分支 signAttachmentUrl→signPrivateUrl→fetch）
  console.log("\n[3] /api/file 代理验证");
  const sample = ex?.results?.find((r) => r.status === "ok");
  const fileRes = await page.request.get(`${BASE}${sample.newUrl}`);
  check("代理 HTTP 200", fileRes.status() === 200, `got ${fileRes.status()}`);
  const ctype = fileRes.headers()["content-type"] ?? "";
  check(`Content-Type image/*（实际 ${ctype}）`, ctype.startsWith("image/"));
  const buf = await fileRes.body();
  check(`文件非空（${buf.length} bytes）`, buf.length > 1000);

  // 中文文件名样本（东莞校区 020公章.png）单独验一条
  const cn = ex?.results?.find((r) => /公章|制作/.test(r.oldUrl));
  if (cn) {
    const cnRes = await page.request.get(`${BASE}${cn.newUrl}`);
    check(`中文文件名样本代理 200（${cn.name}）`, cnRes.status() === 200, `got ${cnRes.status()}`);
  }

  // 4. DB 终态
  console.log("\n[4] DB 终态");
  check("外链清零", Number(devSql(`SELECT count(*) FROM campuses WHERE "contractSealUrl" LIKE 'http%'`)) === 0);
  const apiFileCount = Number(devSql(`SELECT count(*) FROM campuses WHERE "contractSealUrl" LIKE '/api/file/%'`));
  check(`/api/file/ 前缀 ≥ ${before}`, apiFileCount >= before, `count=${apiFileCount}`);

  // 5. 幂等重跑
  console.log("\n[5] 幂等重跑");
  const rerun = (await (await page.request.post(`${BASE}/api/admin/migrate-campus-seals`, { data: {} })).json()).data;
  check("重跑 scanned=0", rerun?.scanned === 0, `scanned=${rerun?.scanned}`);
} finally {
  await browser.close();
}

console.log(`\n========== 结果：${pass} 通过 / ${fail} 失败 ==========`);
process.exit(fail > 0 ? 1 : 0);
