import { adminPass } from "./lib/test-creds.mjs";
// Phase 3「准已支付待对账（status=5）」验证脚本（dev 环境）
//
// 覆盖场景：
//  A) 历史迁移：dev 库已存在的 50 单 offline + reviewStatus=1 应当全部为 status=5
//  B) 新订单 → 提交 offline 凭证 → status: 0→5，Payment.reviewStatus=1
//  C) status=5 时尝试取消 → 后端拒绝（offline 提示语 + 退到财务页）
//  D) status=5 → 财务"通过"对账 → status: 5→10
//  E) 新订单 → 模拟支付（mock，对齐 wechat/alipay 路径）→ status=5 + Payment.reviewStatus=1
//  F) status=5（mock 路径）尝试财务"拒绝"→ 应被拒绝（仅 offline 可拒绝）
//  G) status=5（mock 路径）→ "标记对账异常" → reviewStatus=3，Order.status 维持 5
//  H) 课时回收：建订单后取消 → ClassHour 全删

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems-dev-claude.ben-le.net";
const USER = "admin";
const PASS = adminPass();
const TAG = `P3_${Date.now().toString(36)}`;

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  const failures = [];
  const ok = (m) => console.log(`✅ ${m}`);
  const fail = (m) => { console.log(`❌ ${m}`); failures.push(m); };

  // ===== 登录 =====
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

  // ===== A) 历史迁移检查 =====
  // 印象城 + 斗门两个校区分别查 status=5 数量，sum 应 ≥ 50
  const all = await api("/api/campuses?simple=true");
  const allCampuses = all.body?.data ?? [];
  let sumStatus5 = 0;
  for (const c of allCampuses) {
    const r = await api(`/api/orders?status=5&page=1&pageSize=1&campusId=${c.id}`);
    const t = r.body?.meta?.total ?? 0;
    if (process.env.DEBUG) console.log(`  [debug] campus=${c.name} status=5 total=${t} raw=${JSON.stringify(r.body).slice(0,300)}`);
    sumStatus5 += t;
  }
  if (sumStatus5 >= 50) ok(`A: 历史迁移检查 — status=5 总数 ${sumStatus5}（≥50 基线）`);
  else fail(`A: status=5 总数 ${sumStatus5} < 50（迁移可能丢失）`);

  // ===== 准备校区 + SKU =====
  const campuses = (await api("/api/campuses?simple=true")).body?.data ?? [];
  const yxc = campuses.find((c) => c.name.includes("印象城"));
  if (!yxc) { fail("找不到印象城校区"); await browser.close(); process.exit(1); }
  const campusId = yxc.id;
  ok(`使用印象城: ${campusId}`);

  const courses = (await api(`/api/courses?simple=true&campusId=${campusId}`)).body?.data ?? [];
  let pickedSku = null, pickedCourse = null;
  for (const c of courses) {
    const sku = (c.skus ?? []).find((s) => s.price !== null);
    if (sku) { pickedSku = sku; pickedCourse = c; break; }
  }
  if (!pickedSku) { fail("找不到可用 SKU"); await browser.close(); process.exit(1); }
  ok(`使用 SKU: ${pickedCourse.name}/${pickedSku.name ?? "默认"}`);

  const tpls = pickedSku.periodTemplates ?? [];
  const periods = tpls.map((t) => {
    const seasonal = pickedSku.seasonality !== "rolling";
    const season = seasonal && t.allowedSeasons ? String(t.allowedSeasons).split(",")[0] : null;
    return { seqNo: t.seqNo, season, seasonYear: season ? new Date().getFullYear() : null, classId: null };
  });

  // 工具：建学生 + 订单（共 4 单，对应场景 B/E/H 各 1 单 + 1 个备用）
  async function createStudentAndOrder(suffix) {
    const stuRes = await api("/api/students", {
      method: "POST",
      body: JSON.stringify({
        name: `${TAG}-${suffix}`,
        gender: 1,
        mobile: "139" + String(Date.now()).slice(-8),
        campusId,
      }),
    });
    if (stuRes.status >= 400) throw new Error(`建学生失败 ${suffix}: ${JSON.stringify(stuRes.body)}`);
    const sid = stuRes.body.data.id;

    const orderRes = await api("/api/orders", {
      method: "POST",
      body: JSON.stringify({
        studentId: sid, campusId,
        items: [{ skuId: pickedSku.id, quantity: 1, periods }],
        goodsItems: [],
        discountPolicyIds: [], discountPolicyAmounts: {},
        couponIds: [], depositIds: [], adjustPrice: 0,
      }),
    });
    if (orderRes.status >= 400) throw new Error(`建订单失败 ${suffix}: ${JSON.stringify(orderRes.body)}`);
    return { studentId: sid, orderId: orderRes.body.data.id, orderNo: orderRes.body.data.no };
  }

  // ===== B) 新订单 → 提交 offline 凭证 → status=5 =====
  const sceneB = await createStudentAndOrder("B");
  ok(`B: 建订单 ${sceneB.orderNo}`);
  const offlineSubmit = await api("/api/payments/offline", {
    method: "POST",
    body: JSON.stringify({
      orderId: sceneB.orderId,
      subChannel: "emergency_qr",
      proofImages: ["https://example.com/test-voucher.jpg"],
      proofRemark: `${TAG} 自动化测试`,
      channelOrderNo: `MOCK${Date.now()}`,
    }),
  });
  if (offlineSubmit.status >= 400) {
    fail(`B: 提交 offline 凭证失败: ${JSON.stringify(offlineSubmit.body)}`);
  } else {
    const orderB = (await api(`/api/orders/${sceneB.orderId}`)).body?.data;
    if (orderB?.status === 5 && orderB?.payment?.reviewStatus === 1) {
      ok(`B: status=${orderB.status} + reviewStatus=${orderB.payment.reviewStatus}`);
    } else {
      fail(`B: 期望 status=5 + reviewStatus=1，实际 status=${orderB?.status} + reviewStatus=${orderB?.payment?.reviewStatus}`);
    }
  }

  // ===== C) status=5 尝试取消 → 拒绝 =====
  const cancelB = await api(`/api/orders/${sceneB.orderId}`, {
    method: "PUT",
    body: JSON.stringify({
      _action: "cancel",
      reasonCode: "customer_request",
      reason: "测试取消应被拒绝",
      confirmText: "CANCEL",
    }),
  });
  if (cancelB.status >= 400 && JSON.stringify(cancelB.body).includes("凭证待对账")) {
    ok(`C: status=5 取消被正确拒绝 — ${cancelB.body?.error?.message}`);
  } else {
    fail(`C: status=5 取消未被拒绝（status=${cancelB.status}, body=${JSON.stringify(cancelB.body).slice(0, 200)}）`);
  }

  // ===== D) status=5 → 财务"通过"对账 → status=10 =====
  const paymentB = (await api(`/api/orders/${sceneB.orderId}`)).body?.data?.payment;
  if (paymentB?.id) {
    const review = await api(`/api/payments/${paymentB.id}/review`, {
      method: "POST",
      body: JSON.stringify({ reviewStatus: 2, reviewComment: `${TAG} 通过` }),
    });
    if (review.status >= 400) {
      fail(`D: 财务通过失败: ${JSON.stringify(review.body)}`);
    } else {
      const orderB2 = (await api(`/api/orders/${sceneB.orderId}`)).body?.data;
      if (orderB2?.status === 10 && orderB2?.payment?.reviewStatus === 2) {
        ok(`D: 5→10 + reviewStatus=2`);
      } else {
        fail(`D: 期望 status=10 + reviewStatus=2，实际 status=${orderB2?.status} + reviewStatus=${orderB2?.payment?.reviewStatus}`);
      }
    }
  }

  // ===== E) 新订单 → 模拟支付（mock 路径）→ status=5 + reviewStatus=1 =====
  const sceneE = await createStudentAndOrder("E");
  ok(`E: 建订单 ${sceneE.orderNo}`);
  // 找到该订单的 payment（订单创建时不会自动创建 payment，需要先调创建支付单）
  // 直接通过 simulate 模拟支付：先查 payment id（如果没有，需要创建一个）
  let paymentE = (await api(`/api/orders/${sceneE.orderId}`)).body?.data?.payment;
  if (!paymentE?.id) {
    // 创建一个空 payment 单（无 payMethod，模拟 mock 用）
    // 实际 API 是 POST /api/orders/[id]/confirm-payment 不行，那个直接到 status=10
    // 改用：先创建支付单，再用 simulate
    // 当前路径：/api/payments/[id] POST = simulate
    // 需要先有一个 status=0 的支付单
    // 用 admin 直接调 createPayment for order
    const createPay = await api(`/api/payments`, {
      method: "POST",
      body: JSON.stringify({ orderId: sceneE.orderId }),
    });
    if (createPay.status >= 400) {
      fail(`E: 创建支付单失败: ${JSON.stringify(createPay.body)}`);
    } else {
      paymentE = createPay.body?.data;
    }
  }
  if (paymentE?.id) {
    const sim = await api(`/api/payments/${paymentE.id}`, { method: "POST" });
    if (sim.status >= 400) {
      fail(`E: simulate 失败: ${JSON.stringify(sim.body)}`);
    } else {
      const orderE = (await api(`/api/orders/${sceneE.orderId}`)).body?.data;
      if (orderE?.status === 5 && orderE?.payment?.reviewStatus === 1) {
        ok(`E: simulate 后 status=5 + reviewStatus=1`);
      } else {
        fail(`E: 期望 status=5 + reviewStatus=1，实际 status=${orderE?.status} + reviewStatus=${orderE?.payment?.reviewStatus}`);
      }
    }
  }

  // ===== F) mock 路径尝试"拒绝" → 应被拒绝 =====
  if (paymentE?.id) {
    const reject = await api(`/api/payments/${paymentE.id}/review`, {
      method: "POST",
      body: JSON.stringify({ reviewStatus: 3, reviewComment: `${TAG} 应失败` }),
    });
    if (reject.status >= 400 && JSON.stringify(reject.body).includes("不能拒绝")) {
      ok(`F: mock 路径拒绝被正确阻止 — ${reject.body?.error?.message}`);
    } else {
      fail(`F: mock 路径拒绝未被阻止（status=${reject.status}, body=${JSON.stringify(reject.body).slice(0, 200)}）`);
    }
  }

  // ===== G) mock 路径 → 标记对账异常 → reviewStatus=3，Order.status 维持 5 =====
  if (paymentE?.id) {
    const anomaly = await api(`/api/payments/${paymentE.id}/anomaly`, {
      method: "POST",
      body: JSON.stringify({ reviewComment: `${TAG} 对账异常 渠道方说收到 公司账户没收到` }),
    });
    if (anomaly.status >= 400) {
      fail(`G: 标记异常失败: ${JSON.stringify(anomaly.body)}`);
    } else {
      const orderG = (await api(`/api/orders/${sceneE.orderId}`)).body?.data;
      if (orderG?.status === 5 && orderG?.payment?.reviewStatus === 3) {
        ok(`G: 标记异常后 status=5（维持）+ reviewStatus=3`);
      } else {
        fail(`G: 期望 status=5 + reviewStatus=3，实际 status=${orderG?.status} + reviewStatus=${orderG?.payment?.reviewStatus}`);
      }
    }
  }

  // ===== H) 课时回收：建订单（不付款）→ 取消 → ClassHour 全删 =====
  const sceneH = await createStudentAndOrder("H");
  ok(`H: 建订单 ${sceneH.orderNo}`);
  const orderH = (await api(`/api/orders/${sceneH.orderId}`)).body?.data;
  const beforeCH = orderH?.classHours?.length ?? 0;
  if (beforeCH === 0) { fail(`H: 期望订单创建后有 ClassHour，实际 0`); }
  else { ok(`H: 取消前 ClassHour 数 ${beforeCH}`); }

  const cancelH = await api(`/api/orders/${sceneH.orderId}`, {
    method: "PUT",
    body: JSON.stringify({
      _action: "cancel",
      reasonCode: "customer_request",
      reason: `${TAG} 测试课时回收`,
      confirmText: "CANCEL",
    }),
  });
  if (cancelH.status >= 400) {
    fail(`H: 取消失败: ${JSON.stringify(cancelH.body)}`);
  } else {
    const recycled = cancelH.body?.data?.recycledClassHourCount ?? 0;
    if (recycled === beforeCH && recycled > 0) {
      ok(`H: 取消时回收了 ${recycled} 个 ClassHour（与建单时一致）`);
    } else {
      fail(`H: 期望回收 ${beforeCH} 个，实际 ${recycled}`);
    }
    const orderH2 = (await api(`/api/orders/${sceneH.orderId}`)).body?.data;
    if (orderH2?.status === 30 && (orderH2?.classHours?.length ?? 0) === 0) {
      ok(`H: 取消后 status=30 + ClassHour 已清空`);
    } else {
      fail(`H: 取消后 status=${orderH2?.status}，ClassHour 数 ${orderH2?.classHours?.length}`);
    }
  }

  await browser.close();

  console.log("\n========== 验证结果 ==========");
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
