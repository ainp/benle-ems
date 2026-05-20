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

// ========== 数据同步 ==========

/** 全量同步学生数据到 Meilisearch */
export async function syncStudents() {
  const students = await prisma.student.findMany({
    where: { deletedAt: null },
    include: { campus: { select: { id: true, name: true } } },
  });
  const teacherMap = await computeStudentTeacherUserIdsMap(students.map((s) => s.id));
  const docs = students.map((s) => toStudentDoc(s, teacherMap.get(s.id) ?? []));
  await meili.index(INDEXES.STUDENTS).addDocuments(docs, { primaryKey: "id" });
  return docs.length;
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
  await meili.index(INDEXES.LEADS).addDocuments(docs, { primaryKey: "id" });
  return docs.length;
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
  await meili.index(INDEXES.ORDERS).addDocuments(docs, { primaryKey: "id" });
  return docs.length;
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
  await meili.index(INDEXES.CLASSES).addDocuments(docs, { primaryKey: "id" });
  return docs.length;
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
  await meili.index(INDEXES.AGREEMENTS).addDocuments(docs, { primaryKey: "id" });
  return docs.length;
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
  await meili.index(INDEXES.USERS).addDocuments(docs, { primaryKey: "id" });
  return docs.length;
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
  await meili.index(INDEXES.REFUNDS).addDocuments(docs, { primaryKey: "id" });
  return docs.length;
}

/** 全量同步优惠政策数据 */
export async function syncDiscountPolicies() {
  const policies = await prisma.discountPolicy.findMany({});
  const docs = policies.map(toDiscountPolicyDoc);
  await meili.index(INDEXES.DISCOUNT_POLICIES).addDocuments(docs, { primaryKey: "id" });
  return docs.length;
}

/** 全量同步课程 SKU 数据 */
export async function syncCourseSkus() {
  const skus = await prisma.courseSku.findMany({
    include: { course: { select: { name: true } } },
  });
  const docs = skus.map(toCourseSkuDoc);
  await meili.index(INDEXES.COURSE_SKUS).addDocuments(docs, { primaryKey: "id" });
  return docs.length;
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
  await meili.index(INDEXES.RECONCILIATIONS).addDocuments(docs, { primaryKey: "id" });
  return docs.length;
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
