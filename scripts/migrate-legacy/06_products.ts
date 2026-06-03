/**
 * 06_products - Phase 4：课程分类 + 课程 + SKU + 期模板 + 教材
 *
 * 旧芋道 mall product_spu/sku/category → 新双课程体系（用户决策：方案1 一对一硬迁，人工≈0）。
 * 分流（按 category）：
 *   课程类(67/68/73/71/80/79/72/78/76) → CourseCategory + Course + CourseSku + 期模板(1期)
 *   教辅类(74)                          → Goods
 *   押金(69)/优惠券(75)/测试弃用(19/61)  → 跳过（新系统有 Deposit/Coupon 专门模型）
 * seasonality（用户决策）：spu.season_tag 有→seasonal(解析季节1期) / 无→rolling(四季1期)。
 * 价格单位：旧已是分，直迁标准档 price；priceB=null（旧无优惠档，后续 UI 可补）。
 * 产品全局/总部级：CourseSku.organizationId=null（总部标准，全平台可见）。
 *
 *   npx tsx scripts/migrate-legacy/06_products.ts                 # dry-run + dev
 *   npx tsx scripts/migrate-legacy/06_products.ts --prod --apply  # 写 prod
 */
import {
  parseEtlOptions, banner, getPrisma, getLegacyConn, IdMapStore,
  ensureProdBackup, runInTx,
} from "./lib/etl";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const COURSE_CATS = new Set([67, 68, 73, 71, 80, 79, 72, 78, 76]); // 课程 + 课耗对象
const GOODS_CATS = new Set([74]); // 教辅&周边
// 其余跳过：69押金/75券/19,61测试弃用 等

/** 课程聚合复核稿（两段式第二段）：spu_id → 归并决策。
 *  旧 spu = 逻辑课程×年×季 的笛卡尔展开，按 merge_group 聚合成逻辑 Course。
 *  decision: merge/keep=并入该组的 Course；drop=丢弃（测试数据）。 */
interface MergeMeta { decision: string; courseName: string; group: string; }
function loadCourseMerge(): Map<number, MergeMeta> {
  const f = join(process.cwd(), "scripts/migrate-legacy/course_merge_reviewed.csv");
  const lines = readFileSync(f, "utf8").trim().split(/\r?\n/);
  const header = lines[0].split(",");
  const col = (k: string) => header.indexOf(k);
  const [iSpu, iDec, iName, iGrp] = [col("spu_id"), col("decision"), col("suggested_course_name"), col("merge_group")];
  if (iSpu < 0 || iDec < 0 || iName < 0 || iGrp < 0) throw new Error("course_merge_reviewed.csv 缺必需列");
  const m = new Map<number, MergeMeta>();
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(",");
    m.set(Number(c[iSpu]), { decision: c[iDec].trim(), courseName: c[iName].trim(), group: c[iGrp].trim() });
  }
  return m;
}

// ⚠️ status 语义逐表不同（每表必核）：
//  - product_category 用 mall CommonStatusEnum：0=开启 1=关闭 → mapStatus（与 system_dept 同）
//  - product_spu 用 mall ProductSpuStatus：1=上架(ENABLE) 0=下架(DISABLE) -1=回收(RECYCLE)
//    实证：2024春/秋(过期)=status0、2025/2026(在售)=status1，与 system 语义【完全相反】！
//  - product_sku 无 status 列 → 跟随父 spu。
const mapStatus = (s: number) => (Number(s) === 0 ? 1 : 0); // category 用：0开启→新1启用
const mapSpuStatus = (s: number) => (Number(s) === 1 ? 1 : 0); // spu/sku 用：1上架→新1启用；0下架/-1回收→新0禁用

/** "2024_summer" → { season:"summer", year:2024 } */
function parseSeasonTag(tag: string | null): { season: string | null; year: number | null } {
  if (!tag) return { season: null, year: null };
  const m = String(tag).match(/(\d{4})/);
  const year = m ? parseInt(m[1]) : null;
  const sm = String(tag).toLowerCase().match(/(spring|summer|autumn|fall|winter)/) ||
    (/[春]/.test(tag) ? ["", "spring"] : /[夏暑]/.test(tag) ? ["", "summer"] : /[秋]/.test(tag) ? ["", "autumn"] : /[冬寒]/.test(tag) ? ["", "winter"] : null);
  const season = sm ? (sm[1] === "fall" ? "autumn" : sm[1]) : null;
  return { season, year };
}

async function main() {
  const opts = parseEtlOptions("06_products");
  banner(opts);
  ensureProdBackup(opts);

  const idmap = new IdMapStore(opts.phase, opts.target).load();

  const legacy = await getLegacyConn();
  const [cats] = await legacy.query<any[]>(`SELECT id, parent_id, name, sort, status FROM product_category WHERE deleted=0`);
  const catById = new Map<number, any>(cats.map((c) => [Number(c.id), c]));
  const [spus] = await legacy.query<any[]>(`SELECT * FROM product_spu WHERE deleted=0 ORDER BY id`);
  const [skus] = await legacy.query<any[]>(`SELECT * FROM product_sku WHERE deleted=0 ORDER BY id`);
  await legacy.end();

  const classify = (cid: number): "course" | "goods" | "skip" =>
    COURSE_CATS.has(cid) ? "course" : GOODS_CATS.has(cid) ? "goods" : "skip";

  // CourseCategory 迁入集 = 课程 spu 用到的 category ∪ 祖先链
  const catNeeded = new Set<number>();
  for (const cid of COURSE_CATS) {
    let x: number | undefined = cid;
    while (x && catById.has(x)) { catNeeded.add(x); const p = Number(catById.get(x)!.parent_id); x = p === 0 ? undefined : p; }
  }

  const mergeMap = loadCourseMerge();
  const groupCourseId = new Map<string, string>(); // merge_group → courseId（本次运行内聚合）
  const groupStatus = new Map<string, number>(); // merge_group → status（组内 OR 聚合：任一上架则上架）
  const createdThisRunGroups = new Set<string>(); // 本次运行内【新建】的 merge_group；区分历史遗留——仅本次新建组做 status OR 聚合，历史遗留课程重跑不碰运营态
  const stats = { cat: 0, course: 0, goods: 0, sku: 0, tmpl: 0, skipSpu: 0, skipSku: 0, dropSpu: 0 };
  const prisma = getPrisma(opts);
  try {
    await runInTx(prisma, opts, async (tx) => {
      // 幽灵引用防御（健壮性，2026-05-31 P6.4 发现）：on-disk idmap 在 DB 重置(dev)/硬删(prod 罕见)后
      // 会指向已消失的行，旧逻辑直接 tx.X.update({where:{id}}) → "No record found" 崩溃。
      // aliveById：idmap 命中时先验行是否仍在；不在则返回 false，调用方回退 create 重建并重指 idmap。
      // 与 lessons #217 正交：#217 防「重跑翻已存在归档行的运营态」；幽灵是「行已消失」必须重建保引用完整。
      // 软删行 deletedAt 仍在 → findUnique 命中 → 仍走 update 保护运营态，不会被误判为幽灵复活。
      const aliveById = async (model: any, id: string | undefined): Promise<boolean> =>
        id ? !!(await model.findUnique({ where: { id }, select: { id: true } })) : false;

      // ---- 1. CourseCategory（两遍：先建后挂 parent）----
      for (const cid of catNeeded) {
        const c = catById.get(cid)!;
        const ex = idmap.get("category", String(cid));
        if (await aliveById(tx.courseCategory, ex)) {
          // 重跑：仅更新迁移数据字段（name），保护运营态 status/sort（新系统/UI 可能已调整）
          await tx.courseCategory.update({ where: { id: ex! }, data: { name: String(c.name) } });
        } else {
          // 新建 或 幽灵重建（idmap 命中但行已消失）：create 并（重新）登记 idmap
          const r = await tx.courseCategory.create({ data: { name: String(c.name), sort: Number(c.sort) || 0, status: mapStatus(c.status) } });
          idmap.set("category", String(cid), r.id); stats.cat++;
        }
      }
      for (const cid of catNeeded) {
        const c = catById.get(cid)!;
        const pid = Number(c.parent_id);
        if (pid !== 0 && idmap.get("category", String(pid))) {
          await tx.courseCategory.update({ where: { id: idmap.require("category", String(cid)) }, data: { parentId: idmap.require("category", String(pid)) } });
        }
      }

      // ---- 2. spu → Course / Goods ----
      for (const s of spus) {
        const cid = Number(s.category_id);
        const kind = classify(cid);
        const oldId = String(s.id);
        if (kind === "skip") { stats.skipSpu++; continue; }
        if (kind === "goods") {
          const ex = idmap.get("goodsSpu", oldId);
          if (await aliveById(tx.goods, ex)) {
            // 重跑：仅更新迁移数据字段，保护运营态 status
            await tx.goods.update({ where: { id: ex! }, data: { name: String(s.name), categoryType: "material", price: Number(s.price) || 0 } });
          } else {
            const r = await tx.goods.create({ data: { name: String(s.name), categoryType: "material", price: Number(s.price) || 0, status: mapSpuStatus(s.status) } });
            idmap.set("goodsSpu", oldId, r.id); stats.goods++;
          }
          continue;
        }
        // course：按复核稿 merge_group 聚合（多个年季 spu → 1 个逻辑 Course）
        const meta = mergeMap.get(Number(s.id));
        if (!meta) { stats.skipSpu++; continue; } // 课程类 spu 未在复核稿（异常，复核稿应覆盖全部课程 spu）
        if (meta.decision === "drop") { stats.dropSpu++; continue; } // 丢弃（测试数据），其 sku 也会因 idmap.spu 无值跳过
        const categoryId = idmap.get("category", String(cid));
        if (!categoryId) { stats.skipSpu++; continue; } // 课程 category 未迁（异常）
        // 同 merge_group 复用同一 Course；首个建，其余并入。合并课不绑单一年季 → seasonTag=null。
        // status 组内 OR 聚合：尊重旧系统上下架。旧 0=正常→新1启用；旧 1停用/-1回收→新0禁用。
        // 只要组内有任一上架的年季 spu，合并课就上架；若全部停用/回收，则下架（不擅自复活）。
        // status 二分：迁移仅在「首次 create」决定上下架（按旧系统 OR 聚合）；
        // 「重跑 update 历史遗留课程」绝不碰 status/sort/deletedAt——尊重新系统运营态（06d/06j 归档、UI 调整）。
        const thisStatus = mapSpuStatus(s.status);
        const inMemCourseId = groupCourseId.get(meta.group); // 本次运行内存（必有效）
        let existingCourseId = inMemCourseId ?? idmap.get("courseGroup", meta.group);
        // 幽灵防御：仅当来自持久 idmap（非本次内存新建）且 DB 行已消失 → 视作未建，走 create 重建
        if (existingCourseId && !inMemCourseId && !(await aliveById(tx.course, existingCourseId))) {
          existingCourseId = undefined;
        }
        let courseId: string;
        if (existingCourseId) {
          courseId = existingCourseId;
          if (createdThisRunGroups.has(meta.group)) {
            // 本次新建组的后续年季 spu：延续 create 语义，OR 聚合 status（任一上架则组上架）
            const merged = Math.max(groupStatus.get(meta.group) ?? 0, thisStatus);
            groupStatus.set(meta.group, merged);
            await tx.course.update({ where: { id: courseId }, data: { name: meta.courseName, categoryId, status: merged } });
          } else {
            // 历史遗留课程（上次运行已落库）：仅更新迁移数据字段，保护运营态 status/sort/deletedAt
            await tx.course.update({ where: { id: courseId }, data: { name: meta.courseName, categoryId } });
          }
        } else {
          const r = await tx.course.create({
            data: { name: meta.courseName, categoryId, seasonTag: null, picUrl: (s.pic_url as string) || null, description: (s.description as string) || null, status: thisStatus, sort: 0 },
          });
          courseId = r.id;
          groupStatus.set(meta.group, thisStatus);
          idmap.set("courseGroup", meta.group, courseId);
          createdThisRunGroups.add(meta.group);
          stats.course++;
        }
        groupCourseId.set(meta.group, courseId);
        idmap.set("spu", oldId, courseId); // 多 spu → 同 courseId，供 sku 引用 + Phase 5 订单按 spu_id 找课
      }

      // ---- 3. sku → CourseSku + 期模板（仅课程 spu 的 sku）----
      const spuById = new Map<number, any>(spus.map((s) => [Number(s.id), s]));
      const invalidPrice: string[] = []; // 价格缺失/非法(<=0)的 sku，末尾 fail-fast（绝不用 ||0 伪装成 0）
      for (const k of skus) {
        const spuId = Number(k.spu_id);
        const sMeta = mergeMap.get(spuId);
        if (!sMeta || sMeta.decision === "drop") { stats.skipSku++; continue; } // 父 spu 非课程(goods/skip) 或被 drop
        const courseId = idmap.get("spu", String(spuId));
        if (!courseId) { stats.skipSku++; continue; } // 父课程未建（异常）
        const spu = spuById.get(spuId);
        const { season, year } = parseSeasonTag(spu?.season_tag);
        // 修正：有具体季节(spring/summer/autumn/winter)→seasonal；_Y 全年/无季 → rolling。
        // 原写法 !!season_tag 把 "2026_Y" 误判成 seasonal（全年课应是 rolling）。
        void year;
        const seasonal = !!season;
        const period = Math.round(Number(k.period) || 0);
        const oldId = String(k.id);
        // 双档价（market=标准档划线价 / price=优惠档实收价）。显式校验，绝不用 ||0 把缺失/非法价伪装成 0。
        const promoPrice = k.price == null ? NaN : Number(k.price); // 优惠档（斗门珠峰实际执行）
        const marketNum = k.market_price == null ? NaN : Number(k.market_price);
        const stdPrice = !Number.isNaN(marketNum) && marketNum > 0 ? marketNum : promoPrice; // 标准档；market 缺失/0 时兜底用优惠价
        if (!(promoPrice > 0) || !(stdPrice > 0)) {
          invalidPrice.push(`sku#${oldId}(${k.name || ""}) price=${k.price} market=${k.market_price}`);
          continue; // 不静默写 0，记录后跳过，末尾 fail-fast
        }

        const skuId = idmap.get("sku", oldId);
        // 迁移数据字段（重跑可更新，修迁移 bug 生效）
        const skuDataFields = {
          courseId,
          name: (k.name as string) || null, price: stdPrice, priceB: promoPrice,
          period, seasonality: seasonal ? "seasonal" : "rolling", kind: "normal",
        };
        let courseSku;
        if (await aliveById(tx.courseSku, skuId)) {
          // 重跑：仅更新迁移数据字段，保护运营态 status/organizationId/sort/availableCampusIds/isAnnualPlan/renewalDiscountPolicyId
          // （06d 归档 status=0、加盟商本地覆盖 organizationId、招新/续费/可售校区都是迁移驱动开发成果，绝不覆盖）
          courseSku = await tx.courseSku.update({ where: { id: skuId! }, data: skuDataFields });
        } else {
          // 首次 create 或 幽灵重建（idmap 命中但行已消失）：设运营态初值（status 跟随父年季 spu：旧1上架→新1；旧0/-1→新0，不擅自复活）
          courseSku = await tx.courseSku.create({
            data: { ...skuDataFields, organizationId: null as string | null, status: mapSpuStatus(Number(spu?.status ?? 0)) },
          });
          idmap.set("sku", oldId, courseSku.id); stats.sku++;
        }

        // 期模板（1 期）：seasonal=该季节 / rolling=四季候选；tuition 标准档 / tuitionB 优惠档
        const allowedSeasons = seasonal && season ? season : "spring,summer,autumn,winter";
        await tx.courseSkuPeriodTemplate.upsert({
          where: { skuId_seqNo: { skuId: courseSku.id, seqNo: 1 } },
          update: { allowedSeasons, periodHours: period, tuition: stdPrice, tuitionB: promoPrice, textbookPrice: 0 },
          create: { skuId: courseSku.id, seqNo: 1, allowedSeasons, periodHours: period, tuition: stdPrice, tuitionB: promoPrice, textbookPrice: 0 },
        });
        stats.tmpl++;
      }

      // ---- 安全门禁：退化下限 + 价格完整性（产品不受 RLS，用计数断言）----
      const skuIds = Object.values(idmap.all("sku"));
      // 合并后 Course 数 = 去重的 courseGroup（多 spu 指向同 courseId，不能用 idmap.spu 计数）
      const courseIds = [...new Set(Object.values(idmap.all("courseGroup")))];
      const courseN = await tx.course.count({ where: { id: { in: courseIds } } });
      const skuN = await tx.courseSku.count({ where: { id: { in: skuIds } } });
      // 退化下限：84 spu 聚合成 ~34 逻辑课程（drop 测试 1），SKU 仍一对一 ~342
      if (courseN < 28 || skuN < 280) throw new Error(`产品命中退化：Course ${courseN}(<28) / CourseSku ${skuN}(<280)，回滚`);
      // 价格 fail-fast：缺失/非法(<=0)价格的 sku 直接暴露（绝不静默写 0）
      if (invalidPrice.length > 0) {
        throw new Error(`价格门禁：${invalidPrice.length} 个 sku 价格缺失/非法(<=0)，拒绝迁移（先查源数据）:\n  ` + invalidPrice.slice(0, 10).join("\n  "));
      }
      // 价格门禁：迁入 CourseSku 双档价 + 期模板双档学费必须全 > 0
      // ⚠️ 必须显式列 {x:null}：SQL 三值逻辑下 NULL<=0=UNKNOWN，单 lte:0 匹配不到 NULL（lessons #155）
      const badPrice = await tx.courseSku.count({ where: { id: { in: skuIds }, OR: [{ price: null }, { priceB: null }, { price: { lte: 0 } }, { priceB: { lte: 0 } }] } });
      if (badPrice > 0) throw new Error(`价格门禁：${badPrice} 个 CourseSku price/priceB 为 NULL 或 <=0（0元伪装/缺失），平台目录无法正常定价，回滚`);
      const badTuition = await tx.courseSkuPeriodTemplate.count({ where: { skuId: { in: skuIds }, OR: [{ tuition: null }, { tuitionB: null }, { tuition: { lte: 0 } }, { tuitionB: { lte: 0 } }] } });
      if (badTuition > 0) throw new Error(`价格门禁：${badTuition} 个期模板 tuition/tuitionB 为 NULL 或 <=0，回滚`);
      console.log(`   ✅ 计数门禁：Course ${courseN} / CourseSku ${skuN}；价格门禁：price/priceB/tuition/tuitionB 全 >0`);
      // 聚合诊断（dry-run/apply 均打印）：验证笛卡尔展开已坍缩 + seasonality 修正生效
      const distRaw = await tx.courseSku.findMany({ where: { id: { in: skuIds } }, select: { seasonality: true, status: true } });
      const dist = distRaw.reduce((a, s) => { a[s.seasonality] = (a[s.seasonality] || 0) + 1; return a; }, {} as Record<string, number>);
      const skuOff = distRaw.filter((s) => s.status === 0).length;
      const courseOff = await tx.course.count({ where: { id: { in: courseIds }, status: 0 } });
      const topCourse = await tx.course.findMany({ where: { id: { in: courseIds } }, select: { name: true, _count: { select: { skus: true } } }, orderBy: { skus: { _count: "desc" } }, take: 5 });
      console.log(`   📊 seasonality 分布(seasonal=单季/rolling=全年): ${JSON.stringify(dist)}`);
      console.log(`   📊 迁移建时旧状态(下方将整体归档下架): Course 旧下架 ${courseOff}/${courseN} | SKU 旧下架 ${skuOff}/${skuN}`);
      console.log(`   📊 SKU 最多的 5 门课: ${topCourse.map((c) => `${c.name}(${c._count.skus})`).join(", ")}`);

      // ---- 4. 迁移 catalog 整体下架 + 【历史】前缀（用户决策 2026-06-02）----
      // 手建 seed-* 18 SKU = 活跃在售双课程体系（由 seed-data 灌）；迁移旧库 catalog 仅供历史订单引用 → 全部下架。
      // 活跃产品选择器 course-spu.service 按 status=1 过滤 → 下架行自动隐藏；历史订单详情按 id 引用仍能显示「【历史】xxx」。
      // ⚠️ 归档范围【严格限定本次迁移 idmap 追踪的行】（skuIds/courseIds/catIds），绝不用 `id NOT LIKE 'seed-%'` 盲扫
      //   （Codex stop-time 拦截）——后者会误伤新系统 UI 投产后创建的正常业务目录（cuid 但非迁移产物），
      //   每次重跑（如迁新校区 --include-products）把 UI 新建的活跃课程错误下架+加前缀。
      //   idmap 精确集天然 ⊄ seed-* 手建目录、⊄ UI 新建目录 → 两者都安全不被碰。
      // 幂等：status updateMany 反复置 0 安全；前缀逐行 update 跳过已带前缀（startsWith 守卫）。
      const catIds = Object.values(idmap.all("category"));
      await tx.courseSku.updateMany({ where: { id: { in: skuIds } }, data: { status: 0 } });
      await tx.course.updateMany({ where: { id: { in: courseIds } }, data: { status: 0 } });
      await tx.courseCategory.updateMany({ where: { id: { in: catIds } }, data: { status: 0 } });
      // 【历史】前缀（仅分类/课程；SKU 名如「40课时」不加）：逐行 Prisma update，幂等跳过已带前缀
      const migCourses = await tx.course.findMany({ where: { id: { in: courseIds } }, select: { id: true, name: true } });
      for (const c of migCourses) if (c.name && !c.name.startsWith("【历史】")) await tx.course.update({ where: { id: c.id }, data: { name: `【历史】${c.name}` } });
      const migCats = await tx.courseCategory.findMany({ where: { id: { in: catIds } }, select: { id: true, name: true } });
      for (const c of migCats) if (c.name && !c.name.startsWith("【历史】")) await tx.courseCategory.update({ where: { id: c.id }, data: { name: `【历史】${c.name}` } });
      const downSku = await tx.courseSku.count({ where: { id: { in: skuIds }, status: 0 } });
      const downCourse = await tx.course.count({ where: { id: { in: courseIds }, status: 0 } });
      const downCat = await tx.courseCategory.count({ where: { id: { in: catIds }, status: 0 } });
      console.log(`   📦 迁移 catalog 归档(仅本次 idmap 追踪行：下架+【历史】前缀，供历史订单引用): 分类 ${downCat} / 课程 ${downCourse} / SKU ${downSku}`);
    });

    console.log(`\n统计: CourseCategory ${stats.cat} | Course(聚合后) ${stats.course} | Goods ${stats.goods} | CourseSku ${stats.sku} | 期模板 ${stats.tmpl} | drop spu ${stats.dropSpu} | 跳过 spu ${stats.skipSpu}/sku ${stats.skipSku}`);
    if (opts.apply) { idmap.save(); console.log(`\n✅ 已写入 ${opts.target} 并保存 idmap（${idmap.fileName()}）`); }
    else console.log(`\n🟢 dry-run 完成（已回滚）`);
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error("❌ 迁移失败:", e.message); process.exit(1); });
