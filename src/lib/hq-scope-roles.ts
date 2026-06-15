/**
 * 机构域角色（UserOrganization.scopeRole）单一真相源 — service / route / 前端共用。
 *
 * HQ_SCOPE_ROLE_REQUIRED_ROLES：受治理的「会经 getEffectiveRoles 投影成全局权限」的 HQ scopeRole
 *   白名单 + 主角色匹配约束。
 *     key   = 受治理 scopeRole（设置/编辑时须校验被设用户主角色匹配，防错位提权 lessons #304）
 *     value = 要求被设用户至少拥有其一的主角色
 *   未在内的 scopeRole（hq_bd / franchisee_*）与主角色正交，不在此约束：
 *     - hq_bd 投影 sales、franchisee_* 不投影，靠 franchise:tenant-* 权限 + 行级 orgScope 治理。
 *   为何严格：hq_admin/hq_finance 经投影获 super_admin/finance 全局权限 + orgScopeAll 看全公司，
 *   若主角色低于该档（如 sales 挂 hq_admin）即错位提权。三条写入路径（系统设置-新增用户 /
 *   加盟商-新增成员 / 加盟商-编辑成员）必须共用同一约束，单守一处即留后门。
 */
export const HQ_SCOPE_ROLE_REQUIRED_ROLES: Record<string, readonly string[]> = {
  hq_admin: ["super_admin"],
  hq_finance: ["finance", "super_admin"],
};

/** 组织域角色中文名（HQ + 加盟商，单一来源；前端下拉 / service 报错文案共用） */
export const SCOPE_ROLE_LABELS: Record<string, string> = {
  hq_admin: "总部运营总监",
  hq_finance: "总部财务总监",
  hq_bd: "总部加盟 BD 经理",
  franchisee_owner: "加盟商所有者",
  franchisee_admin: "加盟商管理员",
};
