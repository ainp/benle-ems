/**
 * 角色权限定义
 * 6 种 role.code（user_roles 表）：super_admin / campus_admin / sales / teacher / finance / receptionist
 *
 * 加盟模式（M2.3d）：另有 5 个 scopeRole（user_organizations 表）正交存在：
 *   - HQ Layer: hq_admin / hq_finance / hq_bd
 *   - ORG Layer: franchisee_owner / franchisee_admin
 * 通过 getEffectiveRoles() 单点投影成等价 role.code 进入 hasPermission 链路，
 * 矩阵内 franchise:* 权限点显式声明给 super_admin（hq_admin 经投影命中）。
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

/**
 * scopeRole → role.code 投影规则（M2.3d）
 *
 * 投影只影响 hasPermission 的粗粒度判定，不影响 ctx.roles / ctx.isSuperAdmin / 行级过滤：
 *   - service 层 isSuperAdmin(ctx.roles) 仍精确反映 user_roles 表（hq_admin 不会被错认为 super_admin 跳过行级 RLS）
 *   - 只在 withAuth({permission}) 链路上把 scopeRole 视作等价 role 让权限点放行
 *
 * 投影表设计原则：仅当 scopeRole 的语义范围 ⊆ 投影目标 role.code 的语义范围 时才能投影；
 * 否则越权风险（per-org 角色被错升为 cross-org 等价 role）。
 *
 * HQ Layer 投影（安全）：
 *   - hq_admin   → super_admin（HQ 是单租户期的全部，多租户期 HQ scope = 全公司财务/运营，
 *                  + 行级 orgScope 兜底数据可见性；自然覆盖 franchise:*）
 *   - hq_finance → finance（HQ 财务全局视角；行级 orgScope 兜底）
 *   - hq_bd      → sales（加盟拓展，对应 marketing/schoolin；行级 orgScope 兜底）
 *
 * ORG Layer 不投影（Codex review #187：franchisee_* per-org 范围不能投影成全局 role）：
 *   - franchisee_owner / franchisee_admin 不在表内
 *   - 若投影成 campus_admin，会让该加盟商管理员在 hasPermission 层被视作全局 campus_admin，
 *     扩大 API 表面积（service 若用 ctx.roles=[] 行级兜底则数据空，但若有 service 误用
 *     getEffectiveRoles 做行级判定 → 跨加盟商越权）
 *   - 加盟商内功能由专属 franchise:tenant-* 权限点（M3 阶段定义）+ 行级 orgScope 共同治理
 */
const SCOPE_ROLE_PROJECTION: Record<string, readonly RoleCode[]> = {
  hq_admin: ["super_admin"],
  hq_finance: ["finance"],
  hq_bd: ["sales"],
};

/** 把 scopeRole 投影并 union 到 role.code 集合 */
export function getEffectiveRoles(
  roles: readonly string[],
  scopeRoles: readonly string[]
): RoleCode[] {
  const eff = new Set<string>(roles);
  for (const sr of scopeRoles) {
    const mapped = SCOPE_ROLE_PROJECTION[sr];
    if (mapped) for (const r of mapped) eff.add(r);
  }
  return Array.from(eff) as RoleCode[];
}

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

  // 加盟商管理（M2.3d + M3-A 修正）
  // 读：HQ 全角色都需要看加盟商名单（hq_admin 投影=super_admin 命中；hq_finance 投影=finance 命中）。
  //     hq_bd 投影=sales，故对一线 sales 仍是 deny；hq_bd 走自家 UserOrganization 管 BD 加盟商关系。
  //     M3-A：HQ 财务月结页要先调 /api/organizations 拉加盟商下拉，必须给 finance 投影路径放行，
  //          否则生成路径直接 403（Codex stop-time review 指出）。
  //     一线 finance 也能看 organization 元数据，但金额/列表数据走 organizationScope 行级过滤兜底。
  // 写：仅 HQ 总部老大（投影成 super_admin 命中）；财务专属写动作（生成/核销/重置月结）由 service 层
  //     用 ctx.isHqFinance 单独守卫，避免 hq_admin/hq_bd 越权触发财务动作。
  "franchise:read": ["super_admin", "finance"],
  "franchise:write": ["super_admin"],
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
