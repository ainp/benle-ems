/**
 * 05_orders - 订单迁移（Phase 5）：trade_order → Order + OrderItem + OrderItemPeriod + Agreement
 *
 * 依赖 idmap：01_org_campus(org/dept) · 02_users(user) · 03_students(student) · 04_marketing(lead) · 06_products(spu/sku/goodsSpu)
 * 写 idmap：order(旧trade_order.id→新) · orderItem(旧trade_order_item.id→新，供合同引用)
 *
 *   npx tsx scripts/migrate-legacy/05_orders.ts                 # dry-run + dev
 *   npx tsx scripts/migrate-legacy/05_orders.ts --apply         # 写 dev
 *   npx tsx scripts/migrate-legacy/05_orders.ts --limit 50      # dry-run 仅前 50 单（快速验算法）
 *   npx tsx scripts/migrate-legacy/05_orders.ts --prod --apply  # 写 prod
 *
 * 决策（tasks/explore_phase5_orders.md A~E）：
 *  - 范围：仅 dept_id=114 斗门珠峰（本轮单校区）。
 *  - 状态(C)：旧 0→新 0；旧 10→新 10；cancel_time 非空→新 30。
 *  - 拆期(B+E)：Phase4「1 SKU=1 期」→ 每个课程 item 建 1 个 OrderItemPeriod(seqNo=1)；
 *    season/seasonYear 从 spu.season_tag 推（seasonal 标季节 / rolling 留 null）。
 *  - 金额(3)：数字直迁不重算。核心不变量 tuition + textbookPaid == item.pay_price。
 *  - 教材：Phase4 SKU 价不含教材，教材在 item.material_price；textbookGoodsId 不关联具体 Goods。
 */
import {
  parseEtlOptions, banner, getPrisma, getLegacyConn, IdMapStore,
  ensureProdBackup, runInTx, assertVisibleInTx,
} from "./lib/etl";
import { getCampusConfig } from "./campus-config";
import type { Prisma } from "@prisma/client";

// TARGET_DEPT/HQ_CODE 改由 main 内 opts.deptId + cfg.orgCode 提供（--dept 参数化）

/** spu.season_tag → {season, year}（与 06_products 同逻辑，保持季节口径一致） */
function parseSeasonTag(tag: string | null): { season: string | null; year: number | null } {
  if (!tag) return { season: null, year: null };
  const m = String(tag).match(/(\d{4})/);
  const year = m ? parseInt(m[1]) : null;
  const sm = String(tag).toLowerCase().match(/(spring|summer|autumn|fall|winter)/) ||
    (/[春]/.test(tag) ? ["", "spring"] : /[夏暑]/.test(tag) ? ["", "summer"] : /[秋]/.test(tag) ? ["", "autumn"] : /[冬寒]/.test(tag) ? ["", "winter"] : null);
  const season = sm ? (sm[1] === "fall" ? "autumn" : sm[1]) : null;
  return { season, year };
}

/** 旧 status + cancel_time → 新 Order.status（决策 C） */
function mapOrderStatus(status: number, cancelTime: unknown): number {
  if (cancelTime != null) return 30; // 已取消
  if (Number(status) === 10) return 10; // 已对账（已支付）
  return 0; // 待支付
}

const toDate = (v: unknown): Date | null => (v ? new Date(v as string) : null);
const num = (v: unknown): number => Math.round(Number(v) || 0);

async function main() {
  const opts = parseEtlOptions("05_orders");
  banner(opts);
  ensureProdBackup(opts);

  const limitArg = process.argv.find((a) => a.startsWith("--limit"));
  const limit = limitArg ? parseInt(process.argv[process.argv.indexOf(limitArg) + 1] ?? limitArg.split("=")[1] ?? "0") : 0;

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
  const mapStudent = (id: unknown) => stu.student?.[String(id)];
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

  // order_id → items / agreements 分组
  const itemsByOrder = new Map<string, any[]>();
  for (const i of items) (itemsByOrder.get(String(i.order_id)) ?? itemsByOrder.set(String(i.order_id), []).get(String(i.order_id))!).push(i);
  const agreementsByOrder = new Map<string, any[]>();
  for (const a of agreements) (agreementsByOrder.get(String(a.order_id)) ?? agreementsByOrder.set(String(a.order_id), []).get(String(a.order_id))!).push(a);

  console.log(`\n旧库 dept ${TARGET_DEPT}: 订单 ${orders.length} / 订单项 ${items.length} / 合同 ${agreements.length}${limit ? `（--limit ${limit}）` : ""}`);

  const stats = {
    order: 0, item: 0, period: 0, agreement: 0,
    skipNoStudent: 0, skipItemNoSpu: 0, depositTopupItem: 0, goodsItem: 0, amountAnomaly: 0,
    statusDist: {} as Record<number, number>,
  };
  const createdOrderIds: string[] = []; // 本批写入的 order id（RLS 可见性门禁用）

  const prisma = getPrisma(opts);
  try {
    await runInTx(prisma, opts, async (tx) => {
      for (const o of orders) {
        const studentId = mapStudent(o.student_id);
        if (!studentId) { stats.skipNoStudent++; continue; } // 学生未迁（非珠峰/已删）→ 跳过整单
        const newStatus = mapOrderStatus(o.status, o.cancel_time);
        stats.statusDist[newStatus] = (stats.statusDist[newStatus] ?? 0) + 1;

        const orderItems = itemsByOrder.get(String(o.id)) ?? [];
        const walletSum = orderItems.reduce((s, i) => s + num(i.wallet_discount_price), 0);

        // 幂等：idmap 优先；DB 自然键 no 兜底
        let orderId = idmap.get("order", o.id);
        if (!orderId) {
          const dup = await tx.order.findUnique({ where: { no: String(o.no) }, select: { id: true } });
          if (dup) orderId = dup.id;
        }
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
        createdOrderIds.push(orderId);
        stats.order++;

        // ---- 订单项 ----
        for (const i of orderItems) {
          const courseId = mapCourse(i.spu_id);
          const goodsId = courseId ? null : mapGoods(i.spu_id);
          if (!courseId && !goodsId) {
            // 父 spu 未迁成课程/商品。区分两类：
            //  ① 定金/补差价/充值虚拟 spu —— 预期跳过（定金归 06_payments→Deposit；补差价归转期）
            //  ② 真异常 —— 应排查
            const nm = nameBySpu.get(String(i.spu_id)) ?? "";
            if (/定金|补差|差价|充值/.test(nm)) stats.depositTopupItem++;
            else stats.skipItemNoSpu++;
            continue;
          }
          const skuId = courseId ? (mapSku(i.sku_id) ?? null) : null;

          const material = num(i.material_price);
          const materialDisc = num(i.material_discount_price);
          const textbookPaidRaw = Math.max(0, material - materialDisc);
          const payPrice = num(i.pay_price);
          // 钳制：教材实付不超过项实付。旧库存在脏/测试单（pay_price=1分却挂¥100教材）→
          // 不钳制会破坏不变量。钳制后 tuition + textbookPaid == payPrice 恒成立，且不丢单。
          const textbookPaid = Math.min(textbookPaidRaw, payPrice);
          const tuitionPaid = payPrice - textbookPaid; // 恒 >= 0
          const originalPrice = num(i.price);

          // 幂等：idmap 优先；DB 自然键 (orderId, 旧item标识) 难定，靠 idmap + 重跑前清理
          let itemId = idmap.get("orderItem", i.id);
          const itemData: Prisma.OrderItemUncheckedCreateInput = {
            orderId,
            courseId: courseId ?? null,
            skuId,
            goodsId: goodsId ?? null,
            courseName: (i.spu_name as string) || (i.name as string) || "未知",
            skuName: (i.name as string) || null,
            period: num(i.period),
            quantity: Number(i.count) || 1,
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

          if (!courseId) { stats.goodsItem++; continue; } // 商品项无期

          // ---- 期（1 期，对齐 Phase4「1 SKU=1 期」） ----
          if (textbookPaidRaw > payPrice) stats.amountAnomaly++; // 疑似测试/脏单：教材原价>项实付（已钳制，不变量仍成立）
          const { season, year } = seasonBySpu.get(String(i.spu_id)) ?? { season: null, year: null };
          const recognized = newStatus >= 10 && textbookPaid > 0;
          const periodData: Prisma.OrderItemPeriodUncheckedCreateInput = {
            orderItemId: itemId,
            seqNo: 1,
            season: season, // seasonal→具体季节 / rolling→null
            seasonYear: season ? year : null,
            periodHours: num(i.period),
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
          let formData: Prisma.InputJsonValue | undefined;
          try { formData = a.form_data ? JSON.parse(a.form_data) : undefined; } catch { formData = undefined; }
          const aOrderItemId = a.order_item_id ? idmap.get("orderItem", a.order_item_id) ?? null : null;
          const agNo = (a.agreement_no as string) || `AG${a.id}`;
          let agId: string | undefined;
          const existing = await tx.agreement.findFirst({ where: { agreementNo: agNo }, select: { id: true } });
          if (existing) agId = existing.id;
          const agData: Prisma.AgreementUncheckedCreateInput = {
            agreementNo: agNo,
            orderId,
            orderItemId: aOrderItemId,
            organizationId: orgId,
            status: Number(a.status) || 0,
            formDataJson: formData,
            createdAt: toDate(a.create_time) ?? new Date(),
          };
          if (agId) await tx.agreement.update({ where: { id: agId }, data: agData });
          else await tx.agreement.create({ data: agData });
          stats.agreement++;
        }
      }

      // ---- 金额不变量硬门禁（钳制后应 0；切 role 前用 superuser 查） ----
      if (createdOrderIds.length) {
        const bad = await tx.$queryRawUnsafe<{ n: number }[]>(
          `SELECT COUNT(*)::int n FROM order_item_periods p JOIN order_items i ON p."orderItemId"=i.id
           WHERE i."orderId" = ANY($1::text[]) AND p.tuition + p."textbookPaid" <> i."payPrice"`,
          createdOrderIds,
        );
        const n = Number(bad[0].n);
        console.log(`   ${n === 0 ? "✅" : "❌"} 金额不变量 [period.tuition+textbookPaid == item.payPrice]: 违例 ${n}`);
        if (n !== 0) throw new Error(`金额不变量破坏 ${n} 条，事务回滚`);
      }

      // ---- RLS 可见性门禁（orders 受 RLS；commit 前最后一步） ----
      // 精确校验「本批写入的 orderId」在 HQ + ems_app 上下文是否全部可见——
      // organizationId 若填错，RLS 会让对应行不可见 → actual < expected → 事务回滚。
      // 用 id 精确匹配而非全表 count，避免 dev seed/历史数据干扰严格相等。
      if (createdOrderIds.length) {
        await assertVisibleInTx(tx, orgId, async (t) => {
          const rows = await t.$queryRawUnsafe<{ n: number }[]>(
            `SELECT COUNT(*)::int n FROM orders WHERE id = ANY($1::text[])`, createdOrderIds,
          );
          return [{ label: "本批 orders 在 HQ 上下文可见", actual: Number(rows[0].n), expected: createdOrderIds.length }];
        });
      }
    });

    console.log(`\n统计:`);
    console.log(`  Order ${stats.order} | OrderItem ${stats.item}（商品项 ${stats.goodsItem}） | Period ${stats.period} | Agreement ${stats.agreement}`);
    console.log(`  预期跳过：跨校区/已删学生整单 ${stats.skipNoStudent} | 定金/补差价虚拟item ${stats.depositTopupItem}（归 06_payments→Deposit）`);
    console.log(`  ⚠️ 需排查：item 父spu真异常 ${stats.skipItemNoSpu}（应为 0）`);
    console.log(`  ℹ️ 疑似测试/脏单（教材原价>项实付，已钳制不变量仍成立）: ${stats.amountAnomaly}（prod 迁移前可加 pay_price 过滤）`);
    console.log(`  状态分布: ${JSON.stringify(stats.statusDist)}`);
    if (opts.apply) {
      idmap.save();
      console.log(`\n✅ 已写入 ${opts.target} 并保存 idmap（_idmap/${opts.phase}.${opts.target}.json）`);
    } else {
      console.log(`\n🟢 dry-run 完成：已回滚未落库。加 --apply 真正执行。`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error("❌ 迁移失败:", e.message); process.exit(1); });
