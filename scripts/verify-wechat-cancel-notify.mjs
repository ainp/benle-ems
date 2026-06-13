import { adminPass } from "./lib/test-creds.mjs";
// 验证订单取消的微信订阅通知真发送
// 用一个已绑定家长服务号的测试学生（斗门-测试-井岸-学生11）创建并取消订单，
// 等 outbox cron 处理后查 wechat_notifications.status 应为 1（已发送）

import { chromium } from "playwright";

const BASE = "https://ems.ben-le.cn";
const USER = "admin";
const PASS = adminPass();
// 测试学生（已知绑定过家长服务号 openid）
const TEST_STUDENT_ID = "cmonpi9nf002hs901shr9lozw";
const TEST_CAMPUS_ID  = "cmokpzj2i00joqo01ja2ctkid"; // 斗门井岸（非灰度，走 Phase 1 硬释放）
const TAG = `wxn_${Date.now().toString(36)}`;

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  const ok = (m) => console.log(`✅ ${m}`);
  const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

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

  // 找一个斗门可售 SKU（优惠档 priceB 非空）
  const courses = (await api(`/api/courses?simple=true&campusId=${TEST_CAMPUS_ID}`)).body?.data ?? [];
  let pickedSku = null, pickedCourse = null;
  for (const c of courses) {
    const sku = (c.skus ?? []).find((s) => {
      const wl = s.availableCampusIds;
      const inWl = !wl || wl.length === 0 || wl.includes(TEST_CAMPUS_ID);
      return inWl && s.priceB !== null;
    });
    if (sku) { pickedSku = sku; pickedCourse = c; break; }
  }
  if (!pickedSku) { fail("斗门找不到 priceB 的 SKU"); await browser.close(); return; }
  ok(`SKU: ${pickedCourse.name}/${pickedSku.name ?? "默认"}`);

  const tpls = pickedSku.periodTemplates ?? [];
  const periods = tpls.map((t) => {
    const seasonal = pickedSku.seasonality !== "rolling";
    const season = seasonal && t.allowedSeasons ? String(t.allowedSeasons).split(",")[0] : null;
    return { seqNo: t.seqNo, season, seasonYear: season ? new Date().getFullYear() : null, classId: null };
  });

  // 用既有学生创建订单
  const orderRes = await api("/api/orders", {
    method: "POST",
    body: JSON.stringify({
      studentId: TEST_STUDENT_ID, campusId: TEST_CAMPUS_ID,
      items: [{ skuId: pickedSku.id, quantity: 1, periods }],
      goodsItems: [], discountPolicyIds: [], discountPolicyAmounts: {},
      depositIds: [], adjustPrice: 0, remark: `微信通知验证 ${TAG}`,
    }),
  });
  if (orderRes.status >= 400) { fail(`建订单失败: ${JSON.stringify(orderRes.body)}`); await browser.close(); return; }
  const orderId = orderRes.body.data.id;
  const orderNo = orderRes.body.data.no;
  ok(`建订单 ${orderNo}`);

  // 取消（用 customer_request 测最常见路径）
  const cancel = await api(`/api/orders/${orderId}`, {
    method: "PUT",
    body: JSON.stringify({
      _action: "cancel", reasonCode: "customer_request",
      reason: `微信订阅通知验证 ${TAG}`, confirmText: "CANCEL",
    }),
  });
  if (cancel.status !== 200) { fail(`取消失败: ${JSON.stringify(cancel.body)}`); await browser.close(); return; }
  ok("取消通过");

  // 等 outbox cron 跑一次（每 5s）+ 微信 SDK 调用
  console.log("⏳ 等 12s 让 outbox worker 处理...");
  await new Promise((r) => setTimeout(r, 12000));

  console.log(`📋 请用 SQL 检查发送结果:`);
  console.log(`   SELECT type, status, "errorMsg", "wechatMsgId" FROM wechat_notifications`);
  console.log(`     WHERE "relatedId" = '${orderId}' ORDER BY "createdAt" DESC;`);
  console.log(`\n📋 测试痕迹: 订单 ${orderNo} (${orderId}, status=30)，学生测试-井岸-学生11`);
  await browser.close();
})();
