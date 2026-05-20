// 搜索服务 - 统一导出入口
// 拆分为同步和查询两个子模块

export {
  initSearchIndexes,
  syncStudents, syncLeads, syncOrders,
  syncClasses, syncAgreements, syncUsers,
  syncRefunds, syncDiscountPolicies, syncCourseSkus, syncReconciliations,
  syncAll,
} from "./search-sync.service";
export {
  globalSearch,
  upsertStudentDoc, upsertStudentDocs, deleteStudentDoc,
  upsertLeadDoc, deleteLeadDoc,
  upsertOrderDoc, deleteOrderDoc,
  upsertClassDoc, deleteClassDoc,
  upsertAgreementDoc, deleteAgreementDoc,
  upsertUserDoc, deleteUserDoc,
  upsertRefundDoc, deleteRefundDoc,
  upsertDiscountPolicyDoc, deleteDiscountPolicyDoc,
  upsertCourseSkuDoc, deleteCourseSkuDoc,
  upsertReconciliationDoc, deleteReconciliationDoc,
  fireSearchSync,
  fireRefundSync,
  fireReconciliationSync,
} from "./search-query.service";
