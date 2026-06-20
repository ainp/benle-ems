/**
 * 05_orders - 订单迁移（Phase 5）：trade_order → Order + OrderItem + OrderItemPeriod + Agreement
 *
 * 依赖 idmap：01_org_campus(org/dept) · 02_users(user) · 03_students(student) · 04_marketing(lead) · 06_products(spu/sku/goodsSpu)
 * 写 idmap：order(旧trade_order.id→新) · orderItem(旧trade_order_item.id→新，供合同引用)
 *
 *   npx tsx scripts/migrate-legacy/05_orders.ts                 # dry-run + dev
 *   npx tsx scripts/migrate-legacy/05_orders.ts --apply         # 写 dev
 *   npx tsx scripts/migrate-legacy/05_orders.ts --limit 50      # dry-run 仅前 50 单（快速验算法）
 *   npx tsx scripts/migrate-legacy/05_orders.ts --batch 400     # 自定义分批大小（默认 400）
 *   npx tsx scripts/migrate-legacy/05_orders.ts --prod --apply  # 写 prod
 *   npx tsx scripts/migrate-legacy/05_orders.ts --dept=115 --orphans-only --apply
 *       # 仅补迁「跨校区单」：学生不在本 dept 03 idmap、但在全局 03 idmap（迁在别的校区）的漏单。
 *       # 2026-06-12 盘点（review_migration_silent_drops.md P0）：per-dept studentMap 查不到外校区学生
 *       # 整单 skip，全网漏 256 单 ¥105.9万。与 08f 借读问题同根，修法同源（loadGlobalStudentMap）。
 *
 * 决策（tasks/explore_phase5_orders.md A~E）：
 *  - 范围：仅 dept_id=114 斗门珠峰（本轮单校区）。
 *  - 状态(C)：旧 0→新 0；旧 10→新 10；cancel_time 非空→新 30。
 *  - 拆期(B+E)：Phase4「1 SKU=1 期」→ 每个课程 item 建 1 个 OrderItemPeriod(seqNo=1)；
 *    season/seasonYear 从 spu.season_tag 推（seasonal 标季节 / rolling 留 null）。
 *  - 金额(3)：数字直迁不重算。核心不变量 tuition + textbookPaid == item.pay_price。
 *  - 教材：Phase4 SKU 价不含教材，教材在 item.material_price；textbookGoodsId 不关联具体 Goods。
 *
 * 分批化（P6.6 lessons #222）：单一大事务经 SSH 隧道写 prod 会撞 Prisma 交互式事务 timeout(600s)。
 *  按 BATCH 拆成多个小事务，逐批 commit + 逐批落 idmap → 抗隧道延迟、断点续跑。dev 本地无延迟亦兼容。
 */
import {
  parseEtlOptions, banner, getPrisma, getLegacyConn, IdMapStore,
  ensureProdBackup, runInTx, assertVisibleInTx,
} from "./lib/etl";
import { getCampusConfig } from "./campus-config";
import { parseSeasonTag } from "./lib/season"; // 季节口径单一真相源（08a/08f 共用，杜绝副本漂移）
import { writeWorklist } from "./lib/review"; // 零静默丢弃：skip 订单落人类可读 worklist
import type { Prisma } from "@prisma/client";
import {
  mapFormDataToAgreementFields,
  parseLegacyAgreementFormData,
} from "../../src/lib/agreement-form-data";

// TARGET_DEPT/HQ_CODE 改由 main 内 opts.deptId + cfg.orgCode 提供（--dept 参数化）

/** 旧 status + cancel_time → 新 Order.status（决策 C） */
function mapOrderStatus(status: number, cancelTime: unknown): number {
  if (cancelTime != null) return 30; // 已取消
  if (Number(status) === 10) return 10; // 已对账（已支付）
  return 0; // 待支付
}

const toDate = (v: unknown): Date | null => (v ? new Date(v as string) : null);
const num = (v: unknown): number => Math.round(Number(v) || 0);

async function main() {
  // 数字校验在 parseEtlOptions 内完成（numeric:true）→ 早于下方 ensureProdBackup 的 prod 副作用；非法值在任何 pg_dump 前即拒。
  const opts = parseEtlOptions("05_orders", {
    valueFlags: [{ name: "--limit", numeric: true }, { name: "--batch", numeric: true }],
    boolFlags: ["--orphans-only"],
  });
  const orphansOnly = process.argv.includes("--orphans-only");
  banner(opts);
  ensureProdBackup(opts);

  // 取值统一走 opts.values（单一真相源，已校验为纯数字；勿手搓 process.argv）
  const numArg = (flag: string, dflt: number): number =>
    opts.values[flag] === undefined ? dflt : parseInt(opts.values[flag], 10);
  const limit = numArg("--limit", 0);

  // ---- idmap 加载（自身 + 跨阶段引用，同 target） ----
  const cfg = getCampusConfig(opts.deptId);
  const TARGET_DEPT = opts.deptId;
  const HQ_CODE = cfg.orgCode;
  const idmap = new IdMapStore(opts.phase, opts.target, opts.deptId).load();
  const org = idmap.loadFrom("01_org_campus");
  const usr = idmap.loadFrom("02_users");
  const stu = idmap.loadFrom("03_students");
  const mkt = idmap.loadFrom("04_marketing");
  const prd = idmap.loadFrom("06_products");
  const orgId = org.org?.[HQ_CODE];
  const campusId = org.dept?.[String(TARGET_DEPT)];
  if (!orgId || !campusId) throw new Error("缺 01_org_campus 的 org/dept idmap，请先跑 01");
  if (!prd.spu || !prd.sku) throw new Error("缺 06_products 的 spu/sku idmap，请先 apply 06_products");
  // 跨校区兜底（2026-06-12 P0 修复，同 08f 借读先例）：学生主校区在 A、在本 dept 下单的「跨校区单」，
  // 本 dept 03 idmap 查不到 → 旧版整单 skip（全网漏 256 单）。先本 dept 命中（语义不变），miss 再全局兜底。
  const globalStudentMap = idmap.loadGlobalStudentMap();
  const mapStudentLocal = (id: unknown) => stu.student?.[String(id)];
  const mapStudent = (id: unknown) => mapStudentLocal(id) ?? globalStudentMap[String(id)];
  const mapSeller = (id: unknown) => usr.user?.[String(id)];
  const mapLead = (id: unknown) => mkt.lead?.[String(id)];
  const mapCourse = (spuId: unknown) => prd.spu?.[String(spuId)];
  const mapSku = (skuId: unknown) => prd.sku?.[String(skuId)];
  const mapGoods = (spuId: unknown) => prd.goodsSpu?.[String(spuId)];

  // ---- 旧库读取（全量载入内存，避免 N+1） ----
  const legacy = await getLegacyConn();
  const where114 = `deleted=0 AND tenant_id=1 AND dept_id=${TARGET_DEPT}`;
  const [orders] = await legacy.query<any[]>(
    `SELECT * FROM trade_order WHERE ${where114} ORDER BY id ASC${limit ? ` LIMIT ${limit}` : ""}`,
  );
  const orderIds = orders.map((o) => o.id);
  const inIds = orderIds.length ? orderIds.join(",") : "0";
  const [items] = await legacy.query<any[]>(
    `SELECT * FROM trade_order_item WHERE deleted=0 AND tenant_id=1 AND order_id IN (${inIds}) ORDER BY id ASC`,
  );
  const [agreements] = await legacy.query<any[]>(
    `SELECT * FROM trade_order_agreement WHERE deleted=0 AND tenant_id=1 AND order_id IN (${inIds}) ORDER BY id ASC`,
  );
  // spu.season_tag map（仅本批涉及的 spu）
  const spuIds = [...new Set(items.map((i) => i.spu_id).filter(Boolean))];
  const [spus] = spuIds.length
    ? await legacy.query<any[]>(`SELECT id, season_tag, name FROM product_spu WHERE id IN (${spuIds.join(",")})`)
    : [[] as any[]];
  await legacy.end();
  const seasonBySpu = new Map<string, { season: string | null; year: number | null }>(
    spus.map((s) => [String(s.id), parseSeasonTag(s.season_tag)]),
  );
  const nameBySpu = new Map<string, string>(spus.map((s) => [String(s.id), String(s.name ?? "")]));

  // 虚拟商品 SPU 白名单（定金/押金/补差价/优惠券/充值）：未映射进 catalog（只含课程+教材）但属真实收款，
  // 建无关联记录 OrderItem 保留收款痕迹（lessons #237）。**单一判定源**：items loop「建/跳」与自洽校验
  // expectMapped 共用此函数，避免二者漂移（#237 收尾教训：改处理逻辑必须同步所有派生判定）。
  // 「押金」d115 中珠引入（图书押金 100 元，全库唯一押金 SPU spu_id=676，可退保证金非实物收入）。
  const VIRTUAL_SPU_RE = /定金|押金|补差|差价|充值|优惠券|券/;
  const isKnownVirtualSpu = (spuId: unknown, fallbackName?: unknown) =>
    VIRTUAL_SPU_RE.test(nameBySpu.get(String(spuId)) || String(fallbackName ?? ""));

  // order_id → items / agreements 分组
  const itemsByOrder = new Map<string, any[]>();
  for (const i of items) (itemsByOrder.get(String(i.order_id)) ?? itemsByOrder.set(String(i.order_id), []).get(String(i.order_id))!).push(i);
  const agreementsByOrder = new Map<string, any[]>();
  for (const a of agreements) (agreementsByOrder.get(String(a.order_id)) ?? agreementsByOrder.set(String(a.order_id), []).get(String(a.order_id))!).push(a);

  console.log(`\n旧库 dept ${TARGET_DEPT}: 订单 ${orders.length} / 订单项 ${items.length} / 合同 ${agreements.length}${limit ? `（--limit ${limit}）` : ""}`);

  const stats = {
    order: 0, item: 0, period: 0, agreement: 0,
    skipNoStudent: 0, crossCampusOrder: 0, virtualRecordItem: 0, goodsItem: 0, amountAnomaly: 0,
    statusDist: {} as Record<number, number>,
  };
  const skippedOrders: any[] = []; // 学生全局未迁导致跳过的整单（落 worklist）

  // ---- 单订单迁移逻辑（抽出供分批事务复用）----
  const migrateOneOrder = async (tx: Prisma.TransactionClient, o: any, batchCreatedIds: string[]) => {
    const studentId = mapStudent(o.student_id);
    if (!studentId) { stats.skipNoStudent++; skippedOrders.push(o); return; } // 学生全局未迁（已删/未迁校区）→ 跳过整单 + 落 worklist
    if (!mapStudentLocal(o.student_id)) stats.crossCampusOrder++; // 经全局兜底命中的跨校区单

    // 幂等 order 解析：idmap 优先；DB 自然键 no 兜底。
    // 注：批循环内 idmap.get("order") 恒 undefined（doneSnapshot 已滤掉已落 idmap 的单 + 单内唯一），
    // 故 existingOrder 实由 DB no 命中决定——命中＝「DB 已 commit 但 idmap.save 未落」的崩溃窗口续跑。
    let orderId = idmap.get("order", o.id);
    let existingOrder = false;
    if (!orderId) {
      const dup = await tx.order.findUnique({ where: { no: String(o.no) }, select: { id: true } });
      if (dup) { orderId = dup.id; existingOrder = true; }
    }

    // ★ 下游一致性硬守卫（lessons #222 分批续跑安全 + #138 别用事件型代理键）：既有 order（DB 有但
    //   idmap 无）走 deleteMany 重建会 **cascade 删除 OrderItemPeriod**（OrderItem→period 为 Cascade）。
    //   若这些 period 已承载任何运营态，重建即**静默抹除**。原守卫只查 `class_hours.count`（order 级聚合）
    //   不足——class_hours 是 06m 建的课时账户，是 period 运营态的**代理键**，查不到 period 自身的
    //   选班/消耗/退费/教材收入确认/拆期/转期（lessons #138：行级判断别用事件型代理键）。故改为直接探测
    //   **将被删对象本身及其下游**三类，任一命中即 fail-loud：
    //     ① class_hours（06m 课时账户：删 item 经 ClassHour.orderItemId=SetNull 静默断链）
    //     ② OrderItemPeriod **纯运营态**：consumedHours>0 / classId(选班) / refundedAt(退费) /
    //        splitFromTransferAt(拆期) / transferredFromPeriodId(补满期)
    //     ③ PeriodTransfer 引用（转期运营：fromPeriod 为 Restrict 虽会响亮阻止、newPeriod 为 SetNull 会静默）
    //   ⚠️ 刻意 **不查 textbookRevenueRecognized**（Codex 第八轮）：它不是纯运营态——本脚本建 period 时
    //   就按 `newStatus>=10 && textbookPaid>0` 预设为 true（已支付单的教材收入初始态，见下方 periodData）。
    //   合法崩溃窗口续跑（commit 后 idmap.save 前崩）的单正是刚迁的 status=10 单，其 recognized 恒 true，
    //   若纳入守卫会**误杀合法续跑**。而运营中的二次教材收入确认「首次消耗课时时记」必伴随 consumedHours>0
    //   → 已被 ② 首条覆盖，移除它不漏任何真实运营态。其余 5 条迁移恒默认值（consumedHours:0/classId:null/
    //   refundedAt/拆期/补满期均不写）→ 纯运营信号，合法续跑 period 全初始态、三项全 0、不触发；只有
    //   「在已运营/已完整迁移的库上用陈旧 idmap 重跑」才触发，正该响亮拒绝逼用户从 git/备份恢复 idmap。
    if (existingOrder && orderId) {
      const chCount = await tx.classHour.count({ where: { orderId } });
      const dirtyPeriod = await tx.orderItemPeriod.count({
        where: {
          orderItem: { orderId },
          OR: [
            { consumedHours: { gt: 0 } },
            { classId: { not: null } },
            { refundedAt: { not: null } },
            { splitFromTransferAt: { not: null } },
            { transferredFromPeriodId: { not: null } },
          ],
        },
      });
      const transferRef = await tx.periodTransfer.count({
        where: {
          OR: [
            { fromPeriod: { orderItem: { orderId } } },
            { newPeriod: { orderItem: { orderId } } },
          ],
        },
      });
      const downstream = chCount + dirtyPeriod + transferRef;
      if (downstream > 0) {
        throw new Error(
          `订单 ${o.no}（旧 id=${o.id}）在 DB 已存在且已挂下游运营态` +
          `（课时 ${chCount} / 期运营态 ${dirtyPeriod} / 转期 ${transferRef}），` +
          `但 05_orders idmap 中缺失它 → idmap 已与 DB 不一致（陈旧/丢失）。` +
          `不能安全重处理：删订单项会 cascade 删期、抹除选班/消耗/退费/转期等运营状态，` +
          `半修复 idmap 会让 06m 续跑打空 orderItemId。` +
          `请从 git/备份恢复 _idmap/05_orders.${opts.target}${opts.deptId === 114 ? "" : ".d" + opts.deptId}.json ` +
          `后再续跑，切勿在已运营/已完整迁移的库上用陈旧 idmap 从头重跑 05_orders。`,
        );
      }
    }

    const newStatus = mapOrderStatus(o.status, o.cancel_time);
    stats.statusDist[newStatus] = (stats.statusDist[newStatus] ?? 0) + 1;
    const orderItems = itemsByOrder.get(String(o.id)) ?? [];
    const walletSum = orderItems.reduce((s, i) => s + num(i.wallet_discount_price), 0);

    const orderData = {
      no: String(o.no),
      status: newStatus,
      studentId, campusId, organizationId: orgId,
      leadId: mapLead(o.leads_id) ?? null,
      sellerId: mapSeller(o.seller_id) ?? null,
      totalPrice: num(o.total_price),
      discountPrice: num(o.discount_price),
      adjustPrice: -Math.abs(num(o.adjust_price)), // 统一负数（减价）
      walletPrice: walletSum,
      depositPrice: 0,
      payPrice: num(o.pay_price),
      approvalStatus: 0,
      achievementStatus: (o.achievement_status as string) || null,
      payTime: toDate(o.pay_time),
      remark: (o.remark as string) || null,
      cancelledAt: toDate(o.cancel_time),
      businessType: "new",
      createdAt: toDate(o.create_time) ?? new Date(),
      updatedAt: toDate(o.update_time) ?? new Date(),
    };
    let order;
    if (orderId) order = await tx.order.update({ where: { id: orderId }, data: orderData });
    else { order = await tx.order.create({ data: orderData }); }
    orderId = order.id;
    idmap.set("order", o.id, orderId);
    batchCreatedIds.push(orderId);
    stats.order++;

    // 续跑幂等加固（lessons #222）：order 已在 DB 但 idmap 未落（commit 与 idmap.save 之间崩溃的窗口）
    // → 先清空旧 children 再重建。OrderItem 无业务自然键，不清会重复建 item/period。
    //   · OrderItem.order=Cascade / OrderItemPeriod.orderItem=Cascade → 删 item 连带删 period；
    //   · Agreement.orderItemId=SetNull → 旧合同 item 引用置空、不 RESTRICT 阻塞，随后合同 loop 按
    //     agreementNo findFirst 命中并 UPDATE 回填新 item id，故合同不重复、不悬挂。
    // 安全性：走到这里的既有单已通过上方★三项下游探测（class_hours / period 运营态 / 转期）全 0 的硬守卫，
    // 删 item→cascade 删期不会抹除任何运营状态、不会 SetNull 已建 class_hours 链接；且下方 items loop
    // 会完整重建 orderItem idmap（不留残缺），下游 06m 续跑能正常读到映射。
    if (existingOrder) {
      await tx.orderItem.deleteMany({ where: { orderId } });
    }

    // ---- 订单项 ----
    for (const i of orderItems) {
      const courseId = mapCourse(i.spu_id);
      const goodsId = courseId ? null : mapGoods(i.spu_id);
      if (!courseId && !goodsId) {
        // 父 SPU 未迁进 catalog（catalog 只含课程+教材）。批前「未知未映射 SPU 预检」已 fail-loud 拦截所有未知 SPU
        // （零写入），故此处必为【已知虚拟商品】（定金/补差价/优惠券/充值）= 真实收款（定金=课程总价一部分、旧库 refund 全 0）→
        // 建「无关联记录 OrderItem」(courseId/skuId/goodsId 全 null、courseName=spu 名、金额照常) 保留痕迹，
        // 消除「有 Order/Payment 无 item」空订单 + 对齐 item 级营收（lessons #237）。无 courseId→下方不建期；
        // 06m 课时按旧库 student_class_hour 取数、虚拟单无课时记录 → 不会误生成课时。
        if (isKnownVirtualSpu(i.spu_id, i.spu_name)) {
          stats.virtualRecordItem++; // fall through 建无关联记录 item（skuId 因 courseId 为 null 自动为 null）
        } else {
          // 防御：预检与本判定共用 isKnownVirtualSpu，正常不可达；到此 = 二者漂移 → 硬抛，绝不静默 continue 提交残缺订单。
          throw new Error(`05_orders: 订单 ${o.no} 项 ${i.id} 含未知未映射 SPU（spu_id=${i.spu_id}）逃过批前预检——逻辑漂移，拒绝写入。`);
        }
      }
      const skuId = courseId ? (mapSku(i.sku_id) ?? null) : null;

      // 旧库语义：period(单位课时)/price(单位价) 是「每份」值，count(数量/份数) 是份数；
      //   pay_price/material_price 已是「总额」（验证 pay = price×count − adjust + material）。
      //   总课时 = period×count（= 旧 UI「共X课时」），总原价 = price×count。
      //   故 period/periodHours/originalPrice 必须 ×count；payPrice/material 不乘。运行时 order-price-builders 同口径(×quantity)。
      const count = Number(i.count) || 1;
      const material = num(i.material_price);
      const materialDisc = num(i.material_discount_price);
      const textbookPaidRaw = Math.max(0, material - materialDisc);
      const payPrice = num(i.pay_price);
      // 钳制：教材实付不超过项实付。旧库存在脏/测试单（pay_price=1分却挂¥100教材）→
      // 不钳制会破坏不变量。钳制后 tuition + textbookPaid == payPrice 恒成立，且不丢单。
      const textbookPaid = Math.min(textbookPaidRaw, payPrice);
      const tuitionPaid = payPrice - textbookPaid; // 恒 >= 0
      const originalPrice = num(i.price) * count; // 单位价 × 份数 = 总原价

      // 幂等：idmap 优先；DB 自然键 (orderId, 旧item标识) 难定，靠 idmap + 重跑前清理
      let itemId = idmap.get("orderItem", i.id);
      const itemData: Prisma.OrderItemUncheckedCreateInput = {
        orderId,
        courseId: courseId ?? null,
        skuId,
        goodsId: goodsId ?? null,
        courseName: (i.spu_name as string) || (i.name as string) || "未知",
        skuName: (i.name as string) || null,
        period: num(i.period) * count, // 总课时（与运行时 sku.period×quantity 同口径）
        quantity: count,
        seasonTag: null, // 历史 item 无 season_tag 列，期级 season 由 spu 推
        originalPrice,
        combinationPrice: num(i.combination_discount_price),
        couponPrice: num(i.coupon_price) || num(i.concession_discount_price),
        promotionCodePrice: num(i.code_discount_price),
        discountPolicyPrice: 0,
        adjustPrice: -Math.abs(num(i.adjust_discount_price)),
        payPrice,
        createdAt: toDate(i.create_time) ?? new Date(),
      };
      let item;
      if (itemId) item = await tx.orderItem.update({ where: { id: itemId }, data: itemData });
      else item = await tx.orderItem.create({ data: itemData });
      itemId = item.id;
      idmap.set("orderItem", i.id, itemId);
      stats.item++;

      if (!courseId) { if (goodsId) stats.goodsItem++; continue; } // 商品项/虚拟记录项无期（虚拟项不计入商品项数）

      // ---- 期（1 期，对齐 Phase4「1 SKU=1 期」） ----
      if (textbookPaidRaw > payPrice) stats.amountAnomaly++; // 疑似测试/脏单：教材原价>项实付（已钳制，不变量仍成立）
      const { season, year } = seasonBySpu.get(String(i.spu_id)) ?? { season: null, year: null };
      const recognized = newStatus >= 10 && textbookPaid > 0;
      const periodData: Prisma.OrderItemPeriodUncheckedCreateInput = {
        orderItemId: itemId,
        seqNo: 1,
        season: season, // seasonal→具体季节 / rolling→null
        seasonYear: season ? year : null,
        periodHours: num(i.period) * count, // 总课时（漏乘 count 是本次修复主因）
        tuitionOriginal: Math.max(0, originalPrice - material),
        tuitionDiscount: Math.max(0, Math.max(0, originalPrice - material) - tuitionPaid),
        tuition: tuitionPaid,
        textbookGoodsId: null,
        textbookOriginalPrice: material,
        textbookPaid,
        textbookRevenueRecognized: recognized,
        textbookRecognizedAt: recognized ? toDate(o.pay_time) : null,
        consumedHours: 0, // 排课/课时不在 01~06 范围，留待课时阶段回填
        classId: null,
      };
      await tx.orderItemPeriod.upsert({
        where: { orderItemId_seqNo: { orderItemId: itemId, seqNo: 1 } },
        update: periodData,
        create: periodData,
      });
      stats.period++;
    }

    // ---- 合同 ----
    for (const a of agreementsByOrder.get(String(o.id)) ?? []) {
      const fd = parseLegacyAgreementFormData(a.form_data); // 修旧 bug：对象直用，不再误 JSON.parse
      const mapped = fd ? mapFormDataToAgreementFields(fd) : null; // 提取结构化快照字段
      const aOrderItemId = a.order_item_id ? idmap.get("orderItem", a.order_item_id) ?? null : null;
      // 一期一合同：合同 → 其订单项的期（seqNo 最小）；商品/虚拟项无期 → null
      let orderItemPeriodId: string | null = null;
      if (aOrderItemId) {
        const p = await tx.orderItemPeriod.findFirst({
          where: { orderItemId: aOrderItemId }, orderBy: { seqNo: "asc" }, select: { id: true },
        });
        orderItemPeriodId = p?.id ?? null;
      }
      const buyerSign = fd && typeof fd.buyer_sign === "string" && fd.buyer_sign ? fd.buyer_sign : null;
      const agNo = (a.agreement_no as string) || `AG${a.id}`;
      let agId: string | undefined;
      const existing = await tx.agreement.findFirst({ where: { agreementNo: agNo }, select: { id: true } });
      if (existing) agId = existing.id;
      const agData: Prisma.AgreementUncheckedCreateInput = {
        agreementNo: agNo,
        orderId,
        orderItemId: aOrderItemId,
        orderItemPeriodId,
        organizationId: orgId,
        status: Number(a.status) || 0,
        // 签名先指向旧 CDN（持久化 re-host 到七牛由 06x 回填脚本负责，避免大事务内网络 IO 拖垮分批）
        signatureUrl: buyerSign,
        ...(mapped ?? {}),
        formDataJson: (fd ?? undefined) as Prisma.InputJsonValue | undefined,
        createdAt: toDate(a.create_time) ?? new Date(),
      };
      if (agId) await tx.agreement.update({ where: { id: agId }, data: agData });
      else await tx.agreement.create({ data: agData });
      stats.agreement++;
    }
  };

  // ---- 分批迁移（P6.6 lessons #222）：每批独立小事务 + 批内金额/RLS 门禁 + 批后落 idmap。
  //      任一批违例 → 该批回滚抛错；前序批已 commit+落 idmap，可 --from=05_orders 续跑接力。----
  const BATCH = Math.max(1, numArg("--batch", 400) || 400);
  const doneSnapshot = new Set(Object.keys(idmap.all("order"))); // 续跑：已落库 order 跳过（批=原子，命中即完整迁完）

  // ★ idmap 自洽校验（lessons #222，覆盖 doneSnapshot 旁路）：order idmap 与 orderItem idmap 必须**双向**配套。
  //   doneSnapshot 仅凭 order idmap 判「已完成」并跳过，但本阶段产物是 order+orderItem 两张映射，二者必须互洽。
  //   **正向（order 在 ⟹ items 在）**：半残（order 在、orderItem 缺）会被 doneSnapshot 静默跳过 → 下游 06m
  //     读不到 item 映射、把 class_hours.orderItemId 打空（06m line 79+108）。
  //   **反向（item 在 ⟹ order 在）**：半残（order 缺、orderItem 残留）→ order 不在 doneSnapshot 会被重处理 →
  //     existingOrder 删 item 后，items loop 的 `idmap.get("orderItem")` 命中残留旧 id（已删）→ update 撞 ghost(#221)。
  //   两向都 fail-loud 逼用户从 git/备份恢复 _idmap。反向校验通过后还有优雅副作用：**pending 单必无 orderItem 残留**
  //   → 重处理时 `idmap.get("orderItem")` 恒空、走 create 永不 ghost。fresh run（两 map 皆空）此校验空过。
  {
    const fwdBroken: string[] = []; // order 在、应迁项缺映射
    for (const o of orders) {
      if (!doneSnapshot.has(String(o.id))) continue;
      for (const i of itemsByOrder.get(String(o.id)) ?? []) {
        // 与 items loop「会建 OrderItem」条件一致（共用单一判定源 isKnownVirtualSpu）：课程/商品 或 已知虚拟商品
        // 才建+写 idmap；未知未映射 SPU（真异常）跳过不建不写 → 不期望有 idmap。应建项缺 idmap = 半残（lessons #237 收尾）。
        const willBuild = mapCourse(i.spu_id) || mapGoods(i.spu_id) || isKnownVirtualSpu(i.spu_id, i.spu_name);
        if (willBuild && !idmap.get("orderItem", i.id)) fwdBroken.push(`单 ${o.no}/项 ${i.id}`);
      }
    }
    const itemToOrder = new Map(items.map((i) => [String(i.id), String(i.order_id)]));
    const revBroken: string[] = []; // orderItem 残留、但其父 order 不在 doneSnapshot
    for (const legacyItemId of Object.keys(idmap.all("orderItem"))) {
      const parentOrder = itemToOrder.get(legacyItemId);
      if (!parentOrder) continue; // 该 item 不在本次 legacy 范围（--limit/已删）→ 无从判定，跳过
      if (!doneSnapshot.has(parentOrder)) revBroken.push(`项 ${legacyItemId}→父单旧id ${parentOrder}`);
    }
    if (fwdBroken.length || revBroken.length) {
      const recover = `请从 git/备份恢复 _idmap/05_orders.${opts.target}` +
        `${opts.deptId === 114 ? "" : ".d" + opts.deptId}.json 后再续跑，切勿带半残 idmap 前行。`;
      const parts: string[] = [];
      if (fwdBroken.length) parts.push(`正向 ${fwdBroken.length} 个「order 已迁但 orderItem 缺映射」` +
        `（前若干：${fwdBroken.slice(0, 5).join("、")}）→ doneSnapshot 跳过 + 06m 打空 class_hours.orderItemId`);
      if (revBroken.length) parts.push(`反向 ${revBroken.length} 个「orderItem 残留但父 order 缺映射」` +
        `（前若干：${revBroken.slice(0, 5).join("、")}）→ 重处理删 item 后 update 撞 ghost`);
      throw new Error(`05_orders idmap 自洽校验失败：${parts.join("；")}。${recover}`);
    }
  }

  // --orphans-only：严格只补「本 dept miss + 全局命中」的跨校区单。漂移单（快照后新单，学生在本 dept）、
  // 已删/未迁学生的单都不在范围——保证增量补迁不掺入快照不一致数据。
  const pending = orders
    .filter((o) => !doneSnapshot.has(String(o.id)))
    .filter((o) => !orphansOnly || (!mapStudentLocal(o.student_id) && !!globalStudentMap[String(o.student_id)]));
  const batchCount = Math.ceil(pending.length / BATCH);
  console.log(`分批迁移：待处理 ${pending.length} / 总 ${orders.length}（已完成 ${orders.length - pending.length}）` +
    `${orphansOnly ? "【orphans-only 跨校区补迁】" : ""} | 批大小 ${BATCH} | 批数 ${batchCount}`);

  // ★ 未知未映射 SPU 预检（写库前 fail-loud，lessons #237 收尾 / #235·#236 同源）：扫【全部 dept 订单】（含续跑已迁的）
  //   的每个 item，若某 SPU 既非 catalog 课程/教材、又不在虚拟商品白名单（isKnownVirtualSpu）→ 真异常（多半 catalog
  //   漏建真实课程，或出现新虚拟商品类型）。**拒绝迁移、零写入**——绝不软告警放行后提交「缺该 item」的残缺 Order/Payment。
  //   扫 orders 而非仅 pending：否则续跑时已迁订单（doneSnapshot）的未知 SPU 逃过预检（续跑旁路）；
  //   且预检对【目标库最终态】负责，不只本次新写的批。整单跳过（student 未迁）的订单本就不入库 → 不计。
  {
    const unknownSpu = new Map<string, { name: string; orders: Set<string> }>();
    for (const o of orders) {
      if (!mapStudent(o.student_id)) continue; // 整单跳过（学生未迁/跨校区）的不计
      for (const i of itemsByOrder.get(String(o.id)) ?? []) {
        if (mapCourse(i.spu_id) || mapGoods(i.spu_id) || isKnownVirtualSpu(i.spu_id, i.spu_name)) continue;
        const sid = String(i.spu_id);
        const e = unknownSpu.get(sid) ?? { name: nameBySpu.get(sid) || String(i.spu_name ?? ""), orders: new Set<string>() };
        e.orders.add(String(o.no)); unknownSpu.set(sid, e);
      }
    }
    if (unknownSpu.size > 0) {
      const lines = [...unknownSpu.entries()].slice(0, 10)
        .map(([sid, e]) => `  spu_id=${sid} "${e.name}"（${e.orders.size} 单，如 ${[...e.orders].slice(0, 3).join("/")}）`);
      throw new Error(
        `05_orders 发现 ${unknownSpu.size} 个未知未映射 SPU（既非 catalog 课程/教材，又不在虚拟商品白名单 VIRTUAL_SPU_RE）` +
          `——多半 catalog 漏建真实课程，或出现新虚拟商品类型。拒绝迁移以免提交残缺订单（零写入）：\n${lines.join("\n")}\n` +
          `请：① 真实课程 → 补 catalog（06_products）后从头重迁；② 虚拟商品 → 将其名称模式加入 05_orders 的 VIRTUAL_SPU_RE。`,
      );
    }
  }

  const prisma = getPrisma(opts);
  try {
    for (let bi = 0; bi < pending.length; bi += BATCH) {
      const batch = pending.slice(bi, bi + BATCH);
      const batchNo = Math.floor(bi / BATCH) + 1;
      const batchCreatedIds: string[] = []; // 本批写入的 order id（门禁用）
      await runInTx(prisma, opts, async (tx) => {
        for (const o of batch) await migrateOneOrder(tx, o, batchCreatedIds);

        // ---- 金额不变量硬门禁（本批；钳制后应 0；切 role 前用 superuser 查） ----
        if (batchCreatedIds.length) {
          const bad = await tx.$queryRawUnsafe<{ n: number }[]>(
            `SELECT COUNT(*)::int n FROM order_item_periods p JOIN order_items i ON p."orderItemId"=i.id
             WHERE i."orderId" = ANY($1::text[]) AND p.tuition + p."textbookPaid" <> i."payPrice"`,
            batchCreatedIds,
          );
          const n = Number(bad[0].n);
          if (n !== 0) throw new Error(`金额不变量破坏 ${n} 条（批 ${batchNo}/${batchCount}），事务回滚`);
        }

        // ---- RLS 可见性门禁（本批；orders 受 RLS；commit 前最后一步） ----
        // organizationId 若填错，RLS 会让对应行不可见 → actual < expected → 事务回滚。
        if (batchCreatedIds.length) {
          await assertVisibleInTx(tx, orgId, async (t) => {
            const rows = await t.$queryRawUnsafe<{ n: number }[]>(
              `SELECT COUNT(*)::int n FROM orders WHERE id = ANY($1::text[])`, batchCreatedIds,
            );
            return [{ label: `批 ${batchNo} orders 在 HQ 上下文可见`, actual: Number(rows[0].n), expected: batchCreatedIds.length }];
          });
        }
      });

      // 每批 commit 后立即落 idmap → 续跑可见（dry-run opts.apply=false 不落）
      if (opts.apply) idmap.save();
      console.log(`   ▶ 批 ${batchNo}/${batchCount}（${batch.length} 单）✅ 累计 order ${stats.order} / item ${stats.item} / period ${stats.period} / agreement ${stats.agreement}`);
    }

    console.log(`\n统计:`);
    console.log(`  Order ${stats.order} | OrderItem ${stats.item}（商品/教材项 ${stats.goodsItem} / 虚拟记录项[定金·补差·券] ${stats.virtualRecordItem}） | Period ${stats.period} | Agreement ${stats.agreement}`);
    console.log(`  预期跳过：全局未迁/已删学生整单 ${stats.skipNoStudent} | 跨校区单（全局兜底迁入）${stats.crossCampusOrder}`);
    console.log(`  ✅ 虚拟记录项（定金/补差价/优惠券→无关联 OrderItem 保留收款，不建期/不生课时）: ${stats.virtualRecordItem}`);
    console.log(`  ✅ 未知未映射 SPU：批前预检已 fail-loud 拦截（零残缺订单；能跑到此即 0 未知）`);
    console.log(`  ℹ️ 疑似测试/脏单（教材原价>项实付，已钳制不变量仍成立）: ${stats.amountAnomaly}（prod 迁移前可加 pay_price 过滤）`);
    console.log(`  状态分布: ${JSON.stringify(stats.statusDist)}`);

    // ---- 零静默丢弃（R3）：学生全局未迁导致跳过的整单落人类可读 worklist ----
    if (skippedOrders.length > 0) {
      const skipStuIds = [...new Set(skippedOrders.map((o) => o.student_id))].filter(Boolean);
      const lg2 = await getLegacyConn();
      const [stuRows] = skipStuIds.length
        ? await lg2.query<any[]>(`SELECT id, name, mobile, (deleted+0) deleted FROM student_info WHERE id IN (${skipStuIds.join(",")})`)
        : [[] as any[]];
      await lg2.end();
      const si = new Map(stuRows.map((s: any) => [String(s.id), s]));
      const file = writeWorklist({
        phase: "05_orders", topic: "skip_no_student", target: opts.target, dept: opts.deptId,
        note: "学生全局未迁导致整单跳过。多为测试号(连号手机)或快照后新增(R2 全链重跑可补)；真实在职学生未迁需先补 03_students。按学生名/手机在旧系统核对",
        header: ["订单号", "学生姓名", "手机号", "学生已删", "金额(元)", "订单状态", "旧学生ID", "旧订单ID"],
        rows: skippedOrders.map((o) => {
          const s = si.get(String(o.student_id));
          return [String(o.no), s?.name ?? "(旧库无记录)", s?.mobile ?? "", s?.deleted === 1 ? "是" : "否",
            (num(o.pay_price) / 100).toFixed(2), o.status, String(o.student_id), String(o.id)];
        }),
      });
      console.log(`\n⚠️ 学生未迁跳过 ${skippedOrders.length} 单已写人工核验工作表: ${file}`);
    }

    if (opts.apply) {
      idmap.save();
      console.log(`\n✅ 已写入 ${opts.target} 并保存 idmap（${idmap.fileName()}）`);
    } else {
      console.log(`\n🟢 dry-run 完成：已回滚未落库。加 --apply 真正执行。`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error("❌ 迁移失败:", e.message); process.exit(1); });
