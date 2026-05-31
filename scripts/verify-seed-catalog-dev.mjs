#!/usr/bin/env node
/**
 * dev 验证：课程目录种子（seed-data 共享 .cjs 模块，lessons #218）
 *
 * 覆盖断言（经 Tunnel + 完整应用栈 ems_app + RLS，不绕过应用层）：
 *  - rolling/multi-seasonal 两门真实课程存在
 *  - rolling 4 SKU / seasonal 14 SKU；rolling-160 isAnnualPlan=true 且价 ¥15800/¥12800
 *  - seasonal-150 仅优惠档（price=null, priceB=¥12600）
 *  - 8 个续费 SKU 全部绑定 seed-policy-renew-*
 *  - 招新 7 + 续费 4 = 11 政策（无占位残留重复）；抽样金额核对
 *  - 课程管理页 UI 含两课程名 + 优惠档告警恰为 1 个=240课时(一周两次课)（忠实复刻 prod）
 *  - DB 直查交叉验证（psql 经 superuser，不受 RLS 影响）
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems-dev-claude.ben-le.net";
const results = [];
const ok = (m, d = "") => { console.log(`✅ ${m}${d ? ` — ${d}` : ""}`); results.push({ ok: true, m }); };
const fail = (m, d = "") => { console.log(`❌ ${m}${d ? ` — ${d}` : ""}`); results.push({ ok: false, m }); process.exitCode = 1; };

async function login(page, username, password = "abc123") {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', username);
  await page.fill('input[type="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|home|dashboard|change-password/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
}

function psql(sql) {
  const cmd = `docker exec -e PGPASSWORD=ems_dev_2026 postgres-claude psql -U ems -d ems -t -A -c "${sql.replace(/"/g, '\\"')}"`;
  return execSync(cmd, { encoding: "utf8" }).trim();
}

function unwrap(body) {
  if (Array.isArray(body)) return body;
  if (Array.isArray(body?.data)) return body.data;
  if (Array.isArray(body?.data?.items)) return body.data.items;
  if (Array.isArray(body?.items)) return body.items;
  if (Array.isArray(body?.data?.list)) return body.data.list;
  return [];
}

// ── DB 直查交叉验证（superuser，地面真相）──
const dbPolicies = Number(psql(`SELECT count(*) FROM discount_policies;`));
const dbSeedPolicies = Number(psql(`SELECT count(*) FROM discount_policies WHERE id LIKE 'seed-policy-%';`));
const dbRollingSku = Number(psql(`SELECT count(*) FROM course_skus s JOIN courses c ON c.id=s."courseId" WHERE c.id='seed-course-rolling';`));
const dbSeasonalSku = Number(psql(`SELECT count(*) FROM course_skus s JOIN courses c ON c.id=s."courseId" WHERE c.id='seed-course-seasonal';`));
const dbTpl = Number(psql(`SELECT count(*) FROM course_sku_period_templates t JOIN course_skus s ON s.id=t."skuId" WHERE s.id LIKE 'seed-sku-%';`));
const dbRenewBind = Number(psql(`SELECT count(*) FROM course_skus WHERE id LIKE 'seed-sku-%' AND "renewalDiscountPolicyId" IS NOT NULL;`));
const dbPlaceholder = Number(psql(`SELECT count(*) FROM course_skus WHERE id LIKE 'sku_course_%';`));

console.log(`DB 地面真相: 政策${dbPolicies}(seed${dbSeedPolicies}) rolling SKU${dbRollingSku} seasonal SKU${dbSeasonalSku} 期模板${dbTpl} 续费绑定${dbRenewBind} 占位${dbPlaceholder}`);
dbPolicies === 11 ? ok("DB 政策总数=11（无占位残留）") : fail("DB 政策总数应=11", `实际 ${dbPolicies}`);
dbRollingSku === 4 ? ok("DB rolling SKU=4") : fail("DB rolling SKU 应=4", `实际 ${dbRollingSku}`);
dbSeasonalSku === 14 ? ok("DB seasonal SKU=14") : fail("DB seasonal SKU 应=14", `实际 ${dbSeasonalSku}`);
dbTpl === 48 ? ok("DB 期模板=48") : fail("DB 期模板应=48", `实际 ${dbTpl}`);
dbRenewBind === 8 ? ok("DB 续费绑定 SKU=8") : fail("DB 续费绑定应=8", `实际 ${dbRenewBind}`);
dbPlaceholder >= 18 ? ok("DB 占位课程 SKU 仍在（共存）", `${dbPlaceholder}`) : fail("DB 占位课程应≥18", `实际 ${dbPlaceholder}`);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1680, height: 1400 } });
const page = await ctx.newPage();
try {
  await login(page, "admin");
  ok("admin 登录");

  // ── 课程列表 API（课程管理页同源，含 skus 完整字段）──
  const clRes = await page.request.get(`${BASE}/api/courses?pageSize=100`);
  const courses = unwrap(await clRes.json().catch(() => ({})));
  clRes.ok() ? ok("课程列表 API 可达", `课程数=${courses.length}`) : fail("课程列表 API", `status=${clRes.status()}`);

  const cRolling = courses.find((c) => c.id === "seed-course-rolling");
  const cSeasonal = courses.find((c) => c.id === "seed-course-seasonal");
  cRolling ? ok("rolling 课程存在", cRolling.name) : fail("rolling 课程缺失");
  cSeasonal ? ok("seasonal 课程存在", cSeasonal.name) : fail("seasonal 课程缺失");

  const rSkus = cRolling?.skus ?? [];
  rSkus.length === 4 ? ok("rolling SKU(API)=4") : fail("rolling SKU(API) 应=4", `实际 ${rSkus.length}`);
  rSkus.every((s) => s.seasonality === "rolling") ? ok("rolling 全 SKU seasonality=rolling") : fail("rolling SKU seasonality 异常");
  const r160 = rSkus.find((s) => s.id === "seed-sku-rolling-160");
  (r160 && r160.isAnnualPlan === true && r160.price === 1580000 && r160.priceB === 1280000)
    ? ok("rolling-160 isAnnualPlan=true 且 ¥15800/¥12800")
    : fail("rolling-160 字段不符", r160 ? `annual=${r160.isAnnualPlan} ${r160.price}/${r160.priceB}` : "未找到");

  const sSkus = cSeasonal?.skus ?? [];
  sSkus.length === 14 ? ok("seasonal SKU(API)=14") : fail("seasonal SKU(API) 应=14", `实际 ${sSkus.length}`);
  const s150 = sSkus.find((x) => x.id === "seed-sku-seasonal-150");
  (s150 && s150.price == null && s150.priceB === 1260000)
    ? ok("seasonal-150 仅优惠档(price=null, priceB=¥12600)")
    : fail("seasonal-150 不符", s150 ? `price=${s150.price} priceB=${s150.priceB}` : "未找到");
  const renewBound = sSkus.filter((x) => x.renewalDiscountPolicyId);
  renewBound.length === 8 ? ok("seasonal 续费绑定 SKU(API)=8") : fail("续费绑定应=8", `实际 ${renewBound.length}`);
  renewBound.every((x) => String(x.renewalDiscountPolicyId).startsWith("seed-policy-renew-"))
    ? ok("续费绑定均指向 seed-policy-renew-*") : fail("续费绑定 id 前缀异常");

  // ── 优惠政策 API ──
  const pRes = await page.request.get(`${BASE}/api/discount-policies`);
  const pols = unwrap(await pRes.json().catch(() => ({})));
  pRes.ok() ? ok("优惠政策 API 可达") : fail("优惠政策 API", `status=${pRes.status()}`);
  const news = pols.filter((x) => x.businessType === "new");
  const renews = pols.filter((x) => x.businessType === "renew");
  news.length === 7 ? ok("招新政策=7") : fail("招新政策应=7", `实际 ${news.length}`);
  renews.length === 4 ? ok("续费政策=4") : fail("续费政策应=4", `实际 ${renews.length}`);
  const ceo = pols.find((x) => x.id === "seed-policy-new-ceo");
  (ceo && ceo.value === 150000 && ceo.valueB === 150000) ? ok("总经理优惠 ¥1500/¥1500") : fail("总经理优惠不符", ceo ? `${ceo.value}/${ceo.valueB}` : "未找到");
  const renew150 = pols.find((x) => x.id === "seed-policy-renew-150");
  (renew150 && renew150.value === 0 && renew150.valueB === 100000 && renew150.type === 3)
    ? ok("续费150 标准0/优惠¥1000 type=3") : fail("续费150 不符", renew150 ? `v=${renew150.value} vB=${renew150.valueB} t=${renew150.type}` : "未找到");
  const second = pols.find((x) => x.id === "seed-policy-new-second");
  (second && second.applyTo === "all") ? ok("二胎子女 applyTo=all") : fail("二胎子女 applyTo 应=all", second ? second.applyTo : "未找到");

  // ── UI 截图佐证（settings 用客户端 useState tab，非 URL 参数；须点击 TabsTrigger 触发渲染）──
  await page.goto(`${BASE}/settings`, { waitUntil: "networkidle" }).catch(() => {});
  await page.getByRole("tab", { name: "课程管理" }).click().catch(() => {});
  // CoursesTab 异步 fetch，等课程名实际渲染（冷启动 2s 可能不够 → 等选择器最多 15s）
  await page.getByText("rolling新融合课程", { exact: false }).first().waitFor({ timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(800);
  await page.screenshot({ path: "/tmp/seed-courses.png" });
  const txt = await page.locator("body").innerText().catch(() => "");
  txt.includes("rolling新融合课程") ? ok("课程管理页含 rolling新融合课程") : fail("课程管理页缺 rolling 课程名");
  txt.includes("multi-seasona春暑秋寒") ? ok("课程管理页含 multi-seasona春暑秋寒") : fail("课程管理页缺 seasonal 课程名");

  // 优惠档告警（/api/skus/missing-tier-b，与校区 priceTier 无关，纯按期模板 tuitionB==null 判定）：
  // 240课时(一周两次课) 4 期 tuitionB 全 null（prod 同款，只配标准价）→ 应恰好告警「1 个 seed 规格」。
  // 这证明种子=prod 真实态，不是 bug（详见 lessons #218）。
  const mtb = await page.request.get(`${BASE}/api/skus/missing-tier-b`);
  const mtbArr = unwrap(await mtb.json().catch(() => ({})));
  const seedMissing = mtbArr.filter((x) => String(x.id).startsWith("seed-sku-"));
  (seedMissing.length === 1 && seedMissing[0].id === "seed-sku-seasonal-240tw")
    ? ok("优惠档告警恰为 1 个 seed SKU=240课时(一周两次课)（忠实复刻 prod，非 bug）")
    : fail("优惠档告警与 prod 真实态不符", `命中 ${seedMissing.length} 个: ${seedMissing.map((x) => x.id).join(",")}`);

  await page.getByRole("tab", { name: "优惠政策" }).click().catch(() => {});
  await page.waitForTimeout(1500);
  await page.screenshot({ path: "/tmp/seed-discount.png" });

  const failed = results.filter((x) => !x.ok);
  console.log(`\n${"=".repeat(50)}`);
  console.log(`结果: ${results.length - failed.length}/${results.length} 通过`);
  console.log("截图: /tmp/seed-courses.png  /tmp/seed-discount.png");
  if (failed.length) console.log("失败: " + failed.map((x) => x.m).join("; "));
} catch (e) {
  fail("脚本异常", e.message);
} finally {
  await browser.close();
}
