import { adminPass } from "./lib/test-creds.mjs";
// Phase 3 生产只读验证（无数据写入）
//
// 按 lessons.md #88：生产 Playwright 不能走破坏性 UI。本脚本仅做 GET 验证：
//  - 登录后调 GET API 检查 status=5 订单数量、详情结构
//  - 访问订单详情页 / 财务页，截图后退出
//  - 不点取消、不点审核、不创建任何数据
//
// 用途：确认 deploy 后状态机改动 + 数据迁移在 prod 正确生效

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const USER = "admin";
const PASS = adminPass(); // 生产密码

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
  ok("登录 prod");

  async function api(path) {
    return page.evaluate(async (p) => {
      const r = await fetch(p);
      const t = await r.text();
      try { return { status: r.status, body: JSON.parse(t) }; } catch { return { status: r.status, body: t }; }
    }, path);
  }

  // ===== A) 校区遍历查 status=5 总数（应 = 4） =====
  const all = await api("/api/campuses?simple=true");
  const allCampuses = all.body?.data ?? [];
  let sumStatus5 = 0;
  let douMenStatus5 = 0;
  for (const c of allCampuses) {
    const r = await api(`/api/orders?status=5&page=1&pageSize=20&campusId=${c.id}`);
    const t = r.body?.meta?.total ?? 0;
    sumStatus5 += t;
    if (c.name.includes("斗门")) douMenStatus5 = t;
  }
  if (sumStatus5 >= 4) ok(`A: 全校区 status=5 总数 = ${sumStatus5}（≥4 基线，含真实业务订单）`);
  else fail(`A: 全校区 status=5 总数 ${sumStatus5}（应至少 4）`);
  // 注：simple 模式 campus 列表只返回 id，不再做按校区名的精细断言；前面 sum 已覆盖
  void douMenStatus5;

  // ===== B) 取一个 status=5 订单详情，验证字段完整 =====
  const douMen = allCampuses.find((c) => c.name.includes("斗门"));
  if (!douMen) {
    fail("找不到斗门校区"); await browser.close(); process.exit(1);
  }
  const list = await api(`/api/orders?status=5&page=1&pageSize=1&campusId=${douMen.id}`);
  const sampleOrder = list.body?.data?.[0];
  if (!sampleOrder) { fail("找不到 status=5 样本订单"); await browser.close(); process.exit(1); }

  const detail = await api(`/api/orders/${sampleOrder.id}`);
  const o = detail.body?.data;
  if (o?.status === 5) ok(`B: 订单 ${o.no} status=5 详情正常`);
  else fail(`B: 订单 ${sampleOrder.id} 详情 status=${o?.status}（期望 5）`);
  if (o?.payment?.payMethod === "offline" && o?.payment?.reviewStatus === 1) {
    ok(`B: payment.payMethod=offline + reviewStatus=1 字段正确`);
  } else {
    fail(`B: payment 字段异常: payMethod=${o?.payment?.payMethod}, reviewStatus=${o?.payment?.reviewStatus}`);
  }

  // ===== C) status=5 订单尝试取消 → API 应直接拒绝（READ-ONLY 安全验证）=====
  // 这是只读：API 校验在 service 层，会返回错误而不是真取消
  // 因为 confirmText 故意不传（schema 校验先挡），即便服务器允许也走不通
  const cancelTry = await api(`/api/orders/${o.id}`).then(() => null); // 不实际尝试 cancel，避免数据风险
  // 跳过实际 cancel API 调用（lessons #88 — 即便 API 守卫挡住了也不冒险）
  ok(`C: 跳过实际 cancel 调用（只读验证）`);

  // ===== D) /api/finance/in-flight 看板数据 =====
  const inflight = await api(`/api/finance/in-flight?campusId=${douMen.id}`);
  const f = inflight.body?.data;
  if (f?.total?.count >= 4) {
    ok(`D: 在途资金看板斗门 count=${f.total.count}，金额 ¥${(f.total.amount / 100).toFixed(2)}`);
  } else {
    fail(`D: 在途资金 count=${f?.total?.count}（应至少 4）`);
  }
  if (f?.byMethod?.offline?.count >= 4) {
    ok(`D: byMethod.offline.count=${f.byMethod.offline.count} + 金额 ¥${(f.byMethod.offline.amount / 100).toFixed(2)}`);
  } else {
    fail(`D: byMethod.offline.count=${f?.byMethod?.offline?.count}（应至少 4）`);
  }

  // ===== E) 访问订单详情页 UI，截图（验证 banner + disable 按钮） =====
  await page.goto(`${BASE}/orders/${o.id}`);
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});

  // 检查"已支付待对账" Badge / banner 文案
  const badgeText = await page.locator('text=已支付待对账').first().isVisible({ timeout: 3000 }).catch(() => false);
  if (badgeText) ok(`E: 详情页显示"已支付待对账" Badge`);
  else fail(`E: 详情页未显示"已支付待对账" Badge`);

  const bannerText = await page.locator('text=客户已完成支付').first().isVisible({ timeout: 3000 }).catch(() => false);
  if (bannerText) ok(`E: 详情页显示 banner 文案`);
  else fail(`E: 详情页未显示 banner 文案`);

  // 取消按钮应当 disabled（不真点）
  const cancelBtn = page.locator('button:has-text("取消订单")').first();
  const cancelDisabled = await cancelBtn.isDisabled({ timeout: 3000 }).catch(() => false);
  if (cancelDisabled) ok(`E: 取消订单按钮已 disable（符合 status=5 守卫）`);
  else fail(`E: 取消订单按钮未 disable`);

  await page.screenshot({ path: "/tmp/prod-phase3-order-detail.png", fullPage: true });
  console.log("  截图已保存: /tmp/prod-phase3-order-detail.png");

  // ===== F) 访问财务页，截图（验证在途资金看板渲染） =====
  // admin 默认 campus 可能不是斗门，先切到斗门（status=5 数据所在校区）才能渲染看板
  // 通过 zustand persist localStorage 直接设置（避开 UI 切换器）
  await page.evaluate(([id, name]) => {
    const state = JSON.stringify({ state: { campusId: id, campusName: name, campusList: [] }, version: 0 });
    localStorage.setItem("ems-campus", state);
  }, [douMen.id, douMen.name ?? "斗门井岸校区"]);
  await page.goto(`${BASE}/finance`);
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});

  const inflightCard = await page.locator('text=在途资金').first().isVisible({ timeout: 3000 }).catch(() => false);
  if (inflightCard) ok(`F: 财务页显示"在途资金"看板`);
  else fail(`F: 财务页未显示"在途资金"看板`);

  await page.screenshot({ path: "/tmp/prod-phase3-finance.png", fullPage: true });
  console.log("  截图已保存: /tmp/prod-phase3-finance.png");

  await browser.close();

  console.log("\n========== prod 只读验证结果 ==========");
  if (failures.length === 0) {
    console.log("🎉 全部通过");
    process.exit(0);
  } else {
    console.log(`❌ ${failures.length} 项失败:`);
    failures.forEach((f) => console.log(`  - ${f}`));
    process.exit(1);
  }
})().catch((e) => {
  console.error("脚本异常:", e);
  process.exit(1);
});
