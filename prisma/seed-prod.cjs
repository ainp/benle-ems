/**
 * 生产环境种子（CommonJS，无需 tsx，纯 node 可跑）
 *
 * 内容：
 * 1) 6 个角色（幂等 upsert）
 * 2) admin 用户：
 *    - 不存在时：必须传 ADMIN_INITIAL_PASSWORD（>=8位）才创建
 *    - 已存在时：跳过密码逻辑，不强制要求环境变量
 * 3) 课程级别字典（class_level，KP1~TL3 共 12 条，幂等）
 * 4) 优惠政策（DiscountPolicy，7 条预设，按 name 去重，已存在跳过）
 *
 * 用法（首次重置）：
 *   ADMIN_INITIAL_PASSWORD=xxx node prisma/seed-prod.cjs
 * 用法（每次部署后幂等同步）：
 *   node prisma/seed-prod.cjs
 */
const { PrismaClient } = require("@prisma/client");
const { hash } = require("bcryptjs");

// M2.6 阶段 7（lessons #209 根治）：seed 走 superuser DIRECT_URL，避免 ems_app 非 superuser 连接
// 在 deny-by-default 下被 RLS policy 0 行阻断；fallback DATABASE_URL 保持向后兼容
const prisma = new PrismaClient({
  datasourceUrl: process.env.DIRECT_URL || process.env.DATABASE_URL,
});

// 课程级别字典
const CLASS_LEVELS = [
  { label: "KP1", value: "KP1", sort: 1 },
  { label: "KP2", value: "KP2", sort: 2 },
  { label: "KP3", value: "KP3", sort: 3 },
  { label: "SD1", value: "SD1", sort: 4 },
  { label: "SD1E", value: "SD1E", sort: 5 },
  { label: "SD2", value: "SD2", sort: 6 },
  { label: "LD1", value: "LD1", sort: 7 },
  { label: "LD1E", value: "LD1E", sort: 8 },
  { label: "LD2", value: "LD2", sort: 9 },
  { label: "TL1", value: "TL1", sort: 10 },
  { label: "TL2", value: "TL2", sort: 11 },
  { label: "TL3", value: "TL3", sort: 12 },
];

// 预设优惠政策
const DISCOUNT_POLICIES = [
  { name: "总经理优惠", type: 1, value: 0, scope: 1, needApproval: true, approverType: 1, description: "总经理特批优惠，由校长审批", sort: 1, status: 1 },
  { name: "教师子女", type: 1, value: 0, scope: 1, needApproval: true, approverType: 1, description: "教师子女优惠", sort: 2, status: 1 },
  { name: "大客户/企业优惠", type: 1, value: 0, scope: 1, needApproval: true, approverType: 1, description: "大客户或企业合作优惠", sort: 3, status: 1 },
  { name: "公关优惠", type: 1, value: 0, scope: 1, needApproval: true, approverType: 1, description: "公关关系优惠", sort: 4, status: 1 },
  { name: "员工子女", type: 2, value: 80000, scope: 1, needApproval: true, approverType: 1, description: "员工子女特殊定价：800元/季度（年报3200元）", sort: 5, status: 1 },
  { name: "二胎子女", type: 1, value: 0, scope: 1, needApproval: true, approverType: 1, description: "二胎子女优惠", sort: 6, status: 1 },
  { name: "特殊类别", type: 1, value: 0, scope: 0, needApproval: true, approverType: 2, description: "特殊类别优惠，需由销售总监审批", sort: 7, status: 1 },
];

async function seedRoles() {
  // 角色默认值：仅在角色不存在时使用。已有角色不动 name/description/sort，保护用户在系统设置里的修改。
  const roles = [
    { name: "超级管理员", code: "super_admin", description: "拥有所有权限", sort: 0 },
    { name: "校区管理员", code: "campus_admin", description: "管理单个校区的所有业务", sort: 1 },
    { name: "课程顾问", code: "sales", description: "负责线索跟进和订单创建", sort: 2 },
    { name: "教师", code: "teacher", description: "负责排课、考勤和作业", sort: 3 },
    { name: "前台", code: "receptionist", description: "负责来访登记和信息查询", sort: 4 },
    { name: "财务", code: "finance", description: "负责支付核对和对账", sort: 5 },
  ];
  let created = 0;
  let kept = 0;
  for (const role of roles) {
    const existing = await prisma.role.findUnique({ where: { code: role.code } });
    if (existing) {
      // 已存在：完全跳过，不动用户修改过的 name/description/sort
      kept++;
      continue;
    }
    await prisma.role.create({ data: role });
    created++;
  }
  console.log(`✅ 角色: 新增 ${created}，已存在保留 ${kept}（共 ${roles.length} 个 code）`);
}

async function seedAdmin() {
  const existingAdmin = await prisma.user.findFirst({
    where: { username: "admin", deletedAt: null },
  });

  const adminPassword = process.env.ADMIN_INITIAL_PASSWORD;

  if (existingAdmin) {
    // admin 已存在：仅在显式传了 ADMIN_INITIAL_PASSWORD 时才更新密码
    if (adminPassword) {
      if (adminPassword.length < 8) {
        console.error("❌ ADMIN_INITIAL_PASSWORD 长度不足 8 位");
        process.exit(1);
      }
      const hashedPw = await hash(adminPassword, 12);
      await prisma.user.update({
        where: { id: existingAdmin.id },
        data: { passwordHash: hashedPw },
      });
      console.log("✅ 管理员: admin（密码已更新）");
    } else {
      console.log("✅ 管理员: admin（已存在，跳过密码设置）");
    }
    await ensureSuperAdminRole(existingAdmin.id);
    return;
  }

  // admin 不存在：必须传密码
  if (!adminPassword || adminPassword.length < 8) {
    console.error("❌ admin 用户不存在，需要设置 ADMIN_INITIAL_PASSWORD（至少 8 位）才能创建");
    console.error("   用法: ADMIN_INITIAL_PASSWORD=xxx node prisma/seed-prod.cjs");
    process.exit(1);
  }
  const hashedPw = await hash(adminPassword, 12);
  const admin = await prisma.user.create({
    data: { nickname: "系统管理员", username: "admin", passwordHash: hashedPw, status: 1 },
  });
  await ensureSuperAdminRole(admin.id);
  console.log("✅ 管理员: admin（已创建）");
}

async function ensureSuperAdminRole(userId) {
  const superAdminRole = await prisma.role.findUnique({ where: { code: "super_admin" } });
  if (!superAdminRole) throw new Error("super_admin 角色不存在");
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId, roleId: superAdminRole.id } },
    update: {},
    create: { userId, roleId: superAdminRole.id },
  });
}

async function seedClassLevels() {
  // 课程级别默认值：仅在 value 不存在时插入。已有条目不动 label/sort/status，保护用户修改。
  let created = 0;
  let kept = 0;
  for (const lvl of CLASS_LEVELS) {
    const existing = await prisma.dictionary.findFirst({
      where: { dictType: "class_level", value: lvl.value },
    });
    if (existing) {
      kept++;
      continue;
    }
    await prisma.dictionary.create({
      data: { dictType: "class_level", label: lvl.label, value: lvl.value, sort: lvl.sort, status: 1 },
    });
    created++;
  }
  console.log(`✅ 课程级别字典: 新增 ${created}，已存在保留 ${kept}（共 ${CLASS_LEVELS.length} 条）`);
}

async function seedDiscountPolicies() {
  let created = 0;
  let skipped = 0;
  for (const policy of DISCOUNT_POLICIES) {
    const existing = await prisma.discountPolicy.findFirst({
      where: { name: policy.name },
    });
    if (existing) {
      skipped++;
      continue;
    }
    await prisma.discountPolicy.create({ data: policy });
    created++;
  }
  console.log(`✅ 优惠政策: 新增 ${created}，已存在跳过 ${skipped}（共 ${DISCOUNT_POLICIES.length} 条）`);
}

async function main() {
  console.log("🚀 生产环境种子（幂等同步）...\n");
  await seedRoles();
  await seedAdmin();
  await seedClassLevels();
  await seedDiscountPolicies();
  console.log("\n🎉 生产种子数据完成！");
}

main()
  .catch((e) => {
    console.error("种子执行失败:", e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
