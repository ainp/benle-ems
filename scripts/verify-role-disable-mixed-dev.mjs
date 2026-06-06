// 验证「已勾选角色永不禁用」修复：旧系统迁移的混合角色用户不再死锁，新用户互斥仍生效。
// 复刻 user-form-dialog.tsx 的 isRoleDisabled + 渲染处 disabled 计算（必须与源文件保持一致）。

const MANAGEMENT_ROLES = ["super_admin", "campus_admin", "finance"];
const EXECUTION_ROLES = ["sales", "teacher", "receptionist"];

// dev 库真实角色：id 用 code 占位即可（本脚本只关心 code 与勾选集合）
const ALL_ROLES = [
  { id: "super_admin", code: "super_admin", name: "超级管理员" },
  { id: "campus_admin", code: "campus_admin", name: "校区管理员" },
  { id: "finance", code: "finance", name: "财务" },
  { id: "sales", code: "sales", name: "SDA" },
  { id: "teacher", code: "teacher", name: "教师" },
  { id: "receptionist", code: "receptionist", name: "前台" },
];

function computeDisabledMap(formRoleIds) {
  const selectedRoleCodes = ALL_ROLES.filter((r) => formRoleIds.includes(r.id)).map((r) => r.code);
  const hasManagement = selectedRoleCodes.some((c) => MANAGEMENT_ROLES.includes(c));
  const hasExecution = selectedRoleCodes.some((c) => EXECUTION_ROLES.includes(c));

  function isRoleDisabled(roleCode) {
    if (selectedRoleCodes.length === 0) return false;
    if (hasManagement && EXECUTION_ROLES.includes(roleCode)) return true;
    if (hasExecution && MANAGEMENT_ROLES.includes(roleCode)) return true;
    return false;
  }

  const map = {};
  for (const role of ALL_ROLES) {
    // 修复点：已勾选的角色永远可取消
    map[role.code] = !formRoleIds.includes(role.id) && isRoleDisabled(role.code);
  }
  return map;
}

let pass = 0, fail = 0;
function assert(label, cond) {
  if (cond) { pass++; console.log(`  ✅ ${label}`); }
  else { fail++; console.log(`  ❌ ${label}`); }
}

console.log("场景1：旧混合用户 super_admin+sales（吕金鉴等 11 人）打开弹窗");
{
  const m = computeDisabledMap(["super_admin", "sales"]);
  assert("已勾选 super_admin 可取消（disabled=false）", m.super_admin === false);
  assert("已勾选 sales 可取消（disabled=false）", m.sales === false);
  assert("未勾选 teacher 仍被禁（管理层在场，disabled=true）", m.teacher === true);
  assert("未勾选 campus_admin 仍被禁（执行层在场，disabled=true）", m.campus_admin === true);
}

console.log("场景2：取消 sales 后只剩 super_admin → 互斥恢复");
{
  const m = computeDisabledMap(["super_admin"]);
  assert("super_admin 仍可点", m.super_admin === false);
  assert("sales 被禁（不能再加执行层）", m.sales === true);
  assert("teacher 被禁", m.teacher === true);
  assert("campus_admin 可加（同为管理层）", m.campus_admin === false);
}

console.log("场景3：干净新用户先选 super_admin → 执行层互斥生效");
{
  const m = computeDisabledMap(["super_admin"]);
  assert("执行层 sales/teacher/receptionist 全禁", m.sales && m.teacher && m.receptionist);
  assert("管理层 finance 可选", m.finance === false);
}

console.log("场景4：干净新用户先选 sales → 管理层互斥生效");
{
  const m = computeDisabledMap(["sales"]);
  assert("管理层 super_admin/campus_admin/finance 全禁", m.super_admin && m.campus_admin && m.finance);
  assert("已勾选 sales 可取消", m.sales === false);
  assert("teacher 可加（同为执行层）", m.teacher === false);
}

console.log("场景5：空白（未选任何角色）全部可点");
{
  const m = computeDisabledMap([]);
  assert("全部 6 个角色 disabled=false", Object.values(m).every((v) => v === false));
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
