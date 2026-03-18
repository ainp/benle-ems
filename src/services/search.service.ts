// 搜索服务 - 统一导出入口
// 拆分为同步和查询两个子模块

export { initSearchIndexes, syncStudents, syncLeads, syncOrders, syncAll } from "./search-sync.service";
export { globalSearch, upsertStudentDoc, upsertLeadDoc } from "./search-query.service";
