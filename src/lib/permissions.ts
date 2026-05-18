/**
 * 角色权限定义
 * 6 种角色：super_admin / campus_admin / sales / teacher / finance / receptionist
 */

export const ROLES = {
  SUPER_ADMIN: "super_admin",
  CAMPUS_ADMIN: "campus_admin",
  SALES: "sales",
  TEACHER: "teacher",
  RECEPTIONIST: "receptionist",
  FINANCE: "finance",
} as const;

export type RoleCode = (typeof ROLES)[keyof typeof ROLES];

/** 模块级权限定义 */
const PERMISSIONS: Record<string, RoleCode[]> = {
  // 营销模块
  "marketing:read": ["super_admin", "campus_admin", "sales", "receptionist"],
  "marketing:write": ["super_admin", "campus_admin", "sales", "receptionist"],

  // 学生模块
  "students:read": ["super_admin", "campus_admin", "sales", "teacher", "receptionist"],
  "students:write": ["super_admin", "campus_admin", "sales", "receptionist"],

  // 课程模块
  "products:read": ["super_admin", "campus_admin", "sales", "teacher", "receptionist"],
  "products:write": ["super_admin", "campus_admin", "receptionist"],

  // 订单模块
  "orders:read": ["super_admin", "campus_admin", "sales", "finance", "receptionist"],
  "orders:write": ["super_admin", "campus_admin", "sales", "receptionist"],

  // 财务模块
  // receptionist 仅可读对账 / 退款列表（看清楚财务在做什么），不可写（不能审凭证 / 不能审退款）
  "finance:read": ["super_admin", "campus_admin", "finance", "receptionist"],
  "finance:write": ["super_admin", "finance"],

  // 教务模块
  "classes:read": ["super_admin", "campus_admin", "teacher", "receptionist"],
  "classes:write": ["super_admin", "campus_admin", "teacher", "receptionist"],

  // 课时模块
  "class-hours:read": ["super_admin", "campus_admin", "sales", "teacher", "finance", "receptionist"],
  "class-hours:write": ["super_admin", "campus_admin", "receptionist"],

  // 优惠模块
  "promotions:read": ["super_admin", "campus_admin", "sales", "finance", "receptionist"],
  "promotions:write": ["super_admin", "campus_admin", "receptionist"],

  // 报表模块
  // 老总览报表（保持向后兼容，前台仍可看老聚合卡，迁移完成后下线）
  "reports:read": ["super_admin", "campus_admin", "receptionist"],

  // === 报表中心细分权限（Phase 1，与 plan_reports.md §10 对齐）===
  // 路由 /reports/finance：营收日报 / 月度对账 / 退款分析 / 在途资金看板
  "reports.finance:read": ["super_admin", "campus_admin", "finance"],
  // 路由 /reports/sales：我的工作台 / 漏斗 / 业绩榜 / 续费率 / 到访转化
  "reports.sales:read": ["super_admin", "campus_admin", "sales"],
  // 路由 /reports/teaching：我的班级 / 出勤热力 / 作业批改率
  "reports.teaching:read": ["super_admin", "campus_admin", "teacher"],
  // 路由 /reports/exec：CEO 大盘 / 校区对比 / 经营周报
  "reports.exec:read": ["super_admin", "campus_admin"],
  // 导出能力（CSV/Excel/PDF）受控开关，避免一线全员下载敏感数据
  "reports.export:write": ["super_admin", "campus_admin", "finance"],
  // 订阅自己有权限范围内的报表（行级过滤继承自上面四个 read 权限）
  "reports.subscribe": ["super_admin", "campus_admin", "sales", "teacher", "finance", "receptionist"],

  // 合同模块
  "agreements:read": ["super_admin", "campus_admin", "sales", "finance", "receptionist"],
  "agreements:write": ["super_admin", "campus_admin", "sales", "receptionist"],

  // 系统设置
  "settings:read": ["super_admin", "campus_admin"],
  "settings:write": ["super_admin", "campus_admin"],

  // 校英 SchoolIn（跨销售/跨校区学生校友查询；显式 bypass 销售行级过滤）
  "schoolin:read": ["super_admin", "campus_admin", "sales"],
};

/** 检查用户角色是否有权限 */
export function hasPermission(
  userRoles: RoleCode[],
  permission: string
): boolean {
  const allowedRoles = PERMISSIONS[permission];
  if (!allowedRoles) return false;
  return userRoles.some((role) => allowedRoles.includes(role));
}

/** 检查用户是否为超级管理员 */
export function isSuperAdmin(roles: RoleCode[]): boolean {
  return roles.includes(ROLES.SUPER_ADMIN);
}

/** 是否拥有跨班/跨校区行级直通权限（绕过教师"本班教师"行级校验） */
export function isPrivilegedForRowFilter(roles: readonly string[]): boolean {
  return roles.some((r) =>
    r === ROLES.SUPER_ADMIN || r === ROLES.CAMPUS_ADMIN || r === ROLES.RECEPTIONIST,
  );
}
