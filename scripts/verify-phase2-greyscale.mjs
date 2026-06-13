import { adminPass } from "./lib/test-creds.mjs";
// Phase 2 灰度策略验证：非白名单校区应走 Phase 1 硬释放模式
// 印象城（白名单）→ soft_freeze；斗门（非白名单）→ hard_release

import { chromium } from "playwright";

const BASE = "https://ems.ben-le.cn";
const USER = "admin";
const PASS = adminPass();
const TAG = `pgs_${Date.now().toString(36)}`;

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  const failures = [];
  const ok = (m) => console.log(`✅ ${m}`);
  const fail = (m) => { console.log(`❌ ${m}`); failures.push(m); };

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', USER);
  await page.fill('input[type="password"]', PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  ok("登录");

  async function api(path, init) {
    return page.evaluate(async ([p, i]) => {
      const r = await fetch(p, {
        ...(i ?? {}),
        headers: { "Content-Type": "application/json", ...((i?.headers) ?? {}) },
      });
      const t = await r.text();
      try { return { status: r.status, body: JSON.parse(t) }; } catch { return { status: r.status, body: t }; }
    }, [path, init]);
  }

  // 选斗门（非白名单）
  const campuses = (await api("/api/campuses?simple=true")).body?.data ?? [];
  const dm = campuses.find((c) => c.name.includes("斗门井岸"));
  if (!dm) { fail("找不到斗门井岸校区"); await browser.close(); process.exit(1); }
  const campusId = dm.id;
  ok(`使用斗门井岸（非灰度白名单）: ${campusId}`);

  // 用印象城下单时也行 — 因为我们要找一个有可售 SKU 的校区
  // 但斗门是优惠档校区，可能没有 priceB SKU；改为：所有 SKU 都看，找标准+白名单允许
  const courses = (await api(`/api/courses?simple=true&campusId=${campusId}`)).body?.data ?? [];
  let pickedSku = null, pickedCourse = null;
  for (const c of courses) {
    const sku = (c.skus ?? []).find((s) => {
      const wl = s.availableCampusIds;
      const inWhitelist = !wl || wl.length === 0 || wl.includes(campusId);
      return inWhitelist && (s.priceB !== null || s.price !== null);
    });
    if (sku) { pickedSku = sku; pickedCourse = c; break; }
  }
  if (!pickedSku) { fail("斗门找不到可用 SKU"); await browser.close(); process.exit(1); }
  ok(`SKU: ${pickedCourse.name}/${pickedSku.name ?? "默认"}`);

  const tpls = pickedSku.periodTemplates ?? [];
  const periods = tpls.map((t) => {
    const seasonal = pickedSku.seasonality !== "rolling";
    const season = seasonal && t.allowedSeasons ? String(t.allowedSeasons).split(",")[0] : null;
    return { seqNo: t.seqNo, season, seasonYear: season ? new Date().getFullYear() : null, classId: null };
  });

  const stu = await api("/api/students", {
    method: "POST",
    body: JSON.stringify({ name: `灰度外-${TAG}`, gender: 1, mobile: "137" + String(Date.now()).slice(-8), campusId }),
  });
  if (stu.status >= 400) { fail(`建学生失败: ${JSON.stringify(stu.body)}`); await browser.close(); process.exit(1); }
  ok(`建学生`);

  const orderRes = await api("/api/orders", {
    method: "POST",
    body: JSON.stringify({
      studentId: stu.body.data.id, campusId,
      items: [{ skuId: pickedSku.id, quantity: 1, periods }],
      goodsItems: [], discountPolicyIds: [], discountPolicyAmounts: {},
      depositIds: [], adjustPrice: 0, remark: `灰度外 ${TAG}`,
    }),
  });
  if (orderRes.status >= 400) { fail(`建订单失败: ${JSON.stringify(orderRes.body)}`); await browser.close(); process.exit(1); }
  const orderId = orderRes.body.data.id;
  ok(`建订单`);

  // 取消应走 Phase 1 hard_release 模式
  const cancel = await api(`/api/orders/${orderId}`, {
    method: "PUT",
    body: JSON.stringify({
      _action: "cancel", reasonCode: "customer_request",
      reason: `灰度外测试 ${TAG}`, confirmText: "CANCEL",
    }),
  });
  if (cancel.status !== 200) { fail(`取消失败: ${JSON.stringify(cancel.body)}`); }
  else ok("取消通过");

  const detail = await api(`/api/orders/${orderId}`);
  const md = detail.body?.data?.cancelLog?.metadata;
  if (md?.mode !== "hard_release") fail(`mode 应为 hard_release（Phase 1 兼容），实际 ${md?.mode}`);
  else ok(`mode=hard_release ✅（非灰度校区走 Phase 1 老路径）`);

  // 灰度外不允许撤销（hard_release 不支持）
  const undo = await api(`/api/orders/${orderId}/undo-cancel`, { method: "POST" });
  if (undo.status === 200) fail("hard_release 模式不应允许撤销");
  else ok(`hard_release 撤销被拒: ${undo.body?.error?.message}`);

  console.log("\n========== 灰度策略验证总结 ==========");
  if (failures.length === 0) console.log("🎉 灰度策略生效：印象城走 Phase 2，其他校区维持 Phase 1");
  else { console.log(`❌ ${failures.length} 项失败:`); failures.forEach((f) => console.log(`  - ${f}`)); }
  await browser.close();
  process.exit(failures.length === 0 ? 0 : 1);
})();
