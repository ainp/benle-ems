import { meili, INDEXES } from "@/lib/meilisearch";
import { prisma } from "@/lib/prisma";
import { computeStudentTeacherUserIdsMap } from "./search-query.service";
import {
  toStudentDoc, toLeadDoc, toOrderDoc, toClassDoc, toAgreementDoc, toUserDoc,
  toRefundDoc, toDiscountPolicyDoc, toCourseSkuDoc, toReconciliationDoc,
} from "./search-types";

// ========== 索引初始化 ==========

/** 初始化 Meilisearch 索引和筛选/排序属性 */
export async function initSearchIndexes() {
  // 先确保索引存在并指定主键（避免多 *Id 字段导致主键推断失败）。
  // 索引已存在时 createIndex 会抛错，catch 兜底返回 null，后续仅等待新建任务完成。
  const enqueued = await Promise.all(
    Object.values(INDEXES).map((name) =>
      meili.createIndex(name, { primaryKey: "id" }).catch(() => null),
    ),
  );
  const validTaskUids = enqueued
    .filter((t): t is NonNullable<typeof t> => t !== null)
    .map((t) => t.taskUid);
  if (validTaskUids.length > 0) {
    // Why: waitForTasks 签名是 (uids: number[])；之前直传整个 EnqueuedTask 对象会被解释为 NaN
    //      → 实际未等待索引创建任务完成，settings 阶段可能跑在索引建好之前。
    await meili.tasks.waitForTasks(validTaskUids).catch(() => {});
  }

  const studentsIndex = meili.index(INDEXES.STUDENTS);
  const leadsIndex = meili.index(INDEXES.LEADS);
  const ordersIndex = meili.index(INDEXES.ORDERS);
  const classesIndex = meili.index(INDEXES.CLASSES);
  const agreementsIndex = meili.index(INDEXES.AGREEMENTS);
  const usersIndex = meili.index(INDEXES.USERS);
  const refundsIndex = meili.index(INDEXES.REFUNDS);
  const policiesIndex = meili.index(INDEXES.DISCOUNT_POLICIES);
  const skusIndex = meili.index(INDEXES.COURSE_SKUS);
  const reconciliationsIndex = meili.index(INDEXES.RECONCILIATIONS);

  await Promise.all([
    // students：teacherUserIds 加 filterable 用于 teacher 行级
    studentsIndex.updateFilterableAttributes(["campusId", "gender", "teacherUserIds"]),
    studentsIndex.updateSortableAttributes(["createdAt"]),
    studentsIndex.updateSearchableAttributes(["name", "mobile", "nickname"]),

    leadsIndex.updateFilterableAttributes(["campusId", "salesUserId", "followUpProgress", "intention"]),
    leadsIndex.updateSortableAttributes(["createdAt"]),
    leadsIndex.updateSearchableAttributes(["name", "mobile"]),

    ordersIndex.updateFilterableAttributes(["campusId", "status"]),
    ordersIndex.updateSortableAttributes(["createdAt", "payPrice"]),
    ordersIndex.updateSearchableAttributes(["no", "studentName"]),

    // classes：teacherUserIds 加 filterable 用于 teacher 行级
    classesIndex.updateFilterableAttributes(["campusId", "status", "teacherUserIds", "season", "seasonYear"]),
    classesIndex.updateSortableAttributes(["createdAt"]),
    classesIndex.updateSearchableAttributes(["no", "name", "courseName"]),

    agreementsIndex.updateFilterableAttributes(["campusId", "status", "salesUserId"]),
    agreementsIndex.updateSortableAttributes(["createdAt"]),
    agreementsIndex.updateSearchableAttributes(["agreementNo", "studentName", "parentName", "parentMobile", "orderNo"]),

    // users：roleCodes / campusIds 加 filterable
    usersIndex.updateFilterableAttributes(["campusIds", "roleCodes", "status"]),
    usersIndex.updateSortableAttributes(["createdAt"]),
    usersIndex.updateSearchableAttributes(["username", "nickname", "mobile", "email"]),

    // refunds：campusId / refundType / approvalStatus / status filterable
    refundsIndex.updateFilterableAttributes(["campusId", "refundType", "approvalStatus", "status"]),
    refundsIndex.updateSortableAttributes(["createdAt", "refundPrice"]),
    refundsIndex.updateSearchableAttributes(["no", "reason", "studentName", "orderNo"]),

    // discount_policies：无 campusId（全公司共享），按 type/scope/businessType/status 过滤
    policiesIndex.updateFilterableAttributes(["type", "scope", "businessType", "status"]),
    policiesIndex.updateSortableAttributes(["createdAt"]),
    policiesIndex.updateSearchableAttributes(["name", "description"]),

    // course_skus：无 campusId（商品库全局），按 status/seasonality/kind/isAnnualPlan 过滤
    skusIndex.updateFilterableAttributes(["status", "seasonality", "kind", "isAnnualPlan"]),
    skusIndex.updateSortableAttributes(["createdAt"]),
    skusIndex.updateSearchableAttributes(["name", "courseName"]),

    // reconciliations（仅线下 payment）：campusId / status / reviewStatus / payMethod filterable
    reconciliationsIndex.updateFilterableAttributes(["campusId", "status", "reviewStatus", "payMethod"]),
    reconciliationsIndex.updateSortableAttributes(["createdAt", "price"]),
    reconciliationsIndex.updateSearchableAttributes(["no", "channelOrderNo", "orderNo"]),
  ]);

  console.log("[Meilisearch] 索引初始化完成");
}

// ========== 权威重建工具 ==========

/**
 * 权威重建单个索引：以 docs 为准把索引做成 DB 的精确镜像。
 *
 * Why：`addDocuments` 仅按主键 upsert、**永不删除**孤儿。迁移 DIRECT_URL 直写 / 直接 SQL 硬删 /
 *   dev db-reset 换 id，都会让「DB 已不存在、索引里却滞留」的旧文档（孤儿）随时间累积，
 *   污染全局搜索结果（如能搜到已删学员）。full reindex 必须把索引重建成 DB 查询结果的镜像。
 *
 * 零空窗：孤儿按定义不在最新 docs 集内，先删孤儿绝不会动到存量与即将写入的文档，
 *   重建期间搜索结果不会出现空窗。
 *
 * 安全阀（防比原 bug 更糟的"误清库"）：
 *   docs.length===0 且索引现存>0 → 判定取数异常（如 RLS deny-by-default / 连接故障返回 0 行），
 *   拒绝清库、保持索引冻结（stale 远好于搜索全灭），返回 0 并 console.warn 留痕。
 *
 * 为何只用"0 行"这一道阀、不用"DB 远小于索引"的比例阀：RLS deny 是全有或全无
 *   （无上下文 → 0 行，已被本阀兜住）；唯一的"非零 partial"是错误的单 org 上下文，
 *   但 full reindex 的全部入口（cron catalog + /api/admin/search/init + /api/search/sync）
 *   现都强制包 runWithRlsBypass，架构上不可能落入 partial。比例阀既挡不住真异常，
 *   又会把"重度 bloat 的合法 de-bloat"误判为 under-fetch 而拒绝清理（两者在"DB≪索引"上同形），
 *   反噬本函数要解决的去孤儿目标，故不采用。
 */
async function replaceIndexDocs(
  indexName: string,
  docs: Array<{ id: string }>,
): Promise<number> {
  const index = meili.index(indexName);

  // 先取索引现存总数（limit:1 即可拿到 total），用于安全阀判定
  const probe = await index.getDocuments<{ id: string }>({ fields: ["id"], limit: 1 });
  const indexTotal = probe.total;

  // 安全阀：DB 返回 0 行但索引非空 → 疑似取数异常，拒绝清库
  if (docs.length === 0 && indexTotal > 0) {
    console.warn(
      `[Meilisearch] ${indexName} 跳过重建：DB 返回 0 行但索引现存 ${indexTotal} 条（疑似取数异常，拒绝清库）`,
    );
    return 0;
  }

  // 分页扫描索引内现存全部 id，算出孤儿差集（索引有、DB 无）
  const freshIds = new Set(docs.map((d) => d.id));
  const orphanIds: string[] = [];
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const page = await index.getDocuments<{ id: string }>({
      fields: ["id"],
      limit: pageSize,
      offset,
    });
    for (const d of page.results) {
      if (!freshIds.has(d.id)) orphanIds.push(d.id);
    }
    if (page.results.length === 0 || offset + page.results.length >= page.total) break;
  }

  if (orphanIds.length > 0) {
    await index.deleteDocuments(orphanIds);
    console.log(`[Meilisearch] ${indexName} 清理孤儿 ${orphanIds.length} 条`);
  }

  await index.addDocuments(docs, { primaryKey: "id" });
  return docs.length;
}

// ========== 数据同步 ==========

/** 全量同步学生数据到 Meilisearch */
export async function syncStudents() {
  const students = await prisma.student.findMany({
    where: { deletedAt: null },
    include: { campus: { select: { id: true, name: true } } },
  });
  const teacherMap = await computeStudentTeacherUserIdsMap(students.map((s) => s.id));
  const docs = students.map((s) => toStudentDoc(s, teacherMap.get(s.id) ?? []));
  return replaceIndexDocs(INDEXES.STUDENTS, docs);
}

/** 全量同步线索数据 */
export async function syncLeads() {
  const leads = await prisma.lead.findMany({
    where: { deletedAt: null },
    include: {
      student: { select: { name: true, mobile: true } },
      campus: { select: { id: true, name: true } },
    },
  });
  const docs = leads.map(toLeadDoc);
  return replaceIndexDocs(INDEXES.LEADS, docs);
}

/** 全量同步订单数据 */
export async function syncOrders() {
  const orders = await prisma.order.findMany({
    where: { deletedAt: null },
    include: {
      student: { select: { name: true } },
      campus: { select: { id: true, name: true } },
    },
  });
  const docs = orders.map(toOrderDoc);
  return replaceIndexDocs(INDEXES.ORDERS, docs);
}

/** 全量同步班级数据 */
export async function syncClasses() {
  const classes = await prisma.class.findMany({
    where: { deletedAt: null },
    include: {
      campus: { select: { name: true } },
      course: { select: { name: true } },
      teachers: { select: { userId: true } },
    },
  });
  const docs = classes.map(toClassDoc);
  return replaceIndexDocs(INDEXES.CLASSES, docs);
}

/** 全量同步合同数据 */
export async function syncAgreements() {
  const agreements = await prisma.agreement.findMany({
    include: {
      order: {
        select: {
          no: true, campusId: true, sellerId: true,
          campus: { select: { name: true } },
        },
      },
    },
  });
  const docs = agreements.map(toAgreementDoc);
  return replaceIndexDocs(INDEXES.AGREEMENTS, docs);
}

/** 全量同步用户数据 */
export async function syncUsers() {
  const users = await prisma.user.findMany({
    where: { deletedAt: null },
    include: {
      userRoles: { select: { role: { select: { code: true } } } },
      userCampuses: { select: { campusId: true } },
    },
  });
  const docs = users.map(toUserDoc);
  return replaceIndexDocs(INDEXES.USERS, docs);
}

/** 全量同步退款数据 */
export async function syncRefunds() {
  const refunds = await prisma.refund.findMany({
    include: {
      student: { select: { name: true } },
      campus: { select: { name: true } },
      payment: {
        select: {
          order: { select: { no: true } },
        },
      },
    },
  });
  const docs = refunds.map(toRefundDoc);
  return replaceIndexDocs(INDEXES.REFUNDS, docs);
}

/** 全量同步优惠政策数据 */
export async function syncDiscountPolicies() {
  const policies = await prisma.discountPolicy.findMany({});
  const docs = policies.map(toDiscountPolicyDoc);
  return replaceIndexDocs(INDEXES.DISCOUNT_POLICIES, docs);
}

/** 全量同步课程 SKU 数据 */
export async function syncCourseSkus() {
  const skus = await prisma.courseSku.findMany({
    include: { course: { select: { name: true } } },
  });
  const docs = skus.map(toCourseSkuDoc);
  return replaceIndexDocs(INDEXES.COURSE_SKUS, docs);
}

/** 全量同步对账数据（仅线下支付：payMethod=offline） */
export async function syncReconciliations() {
  const payments = await prisma.payment.findMany({
    where: { payMethod: "offline" },
    include: {
      order: {
        select: {
          no: true,
          campusId: true,
          campus: { select: { name: true } },
        },
      },
    },
  });
  const docs = payments.map(toReconciliationDoc);
  return replaceIndexDocs(INDEXES.RECONCILIATIONS, docs);
}

/** 全量同步所有索引 */
export async function syncAll() {
  const [
    studentCount, leadCount, orderCount,
    classCount, agreementCount, userCount,
    refundCount, policyCount, skuCount, reconciliationCount,
  ] = await Promise.all([
    syncStudents(), syncLeads(), syncOrders(),
    syncClasses(), syncAgreements(), syncUsers(),
    syncRefunds(), syncDiscountPolicies(), syncCourseSkus(), syncReconciliations(),
  ]);
  return {
    studentCount, leadCount, orderCount,
    classCount, agreementCount, userCount,
    refundCount, policyCount, skuCount, reconciliationCount,
  };
}
