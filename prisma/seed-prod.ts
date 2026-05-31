/**
 * 生产环境最小种子数据
 * 只创建：角色 + admin 管理员账号
 *
 * 用法：
 *   ADMIN_INITIAL_PASSWORD=xxx npx tsx prisma/seed-prod.ts
 *
 * 如果未设置 ADMIN_INITIAL_PASSWORD，脚本会报错退出（不使用默认密码）
 */

import { PrismaClient } from "@prisma/client";
import { hash } from "bcryptjs";

// M2.6 阶段 7（lessons #209 根治）：seed 走 superuser DIRECT_URL，fallback DATABASE_URL
const prisma = new PrismaClient({
  datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL,
});

async function main() {
  const adminPassword = process.env.ADMIN_INITIAL_PASSWORD;
  if (!adminPassword || adminPassword.length < 8) {
    console.error("❌ 请设置 ADMIN_INITIAL_PASSWORD 环境变量（至少8位）");
    console.error("   用法: ADMIN_INITIAL_PASSWORD=xxx npx tsx prisma/seed-prod.ts");
    process.exit(1);
  }

  console.log("🚀 生产环境种子数据（最小集）...\n");

  // ── 0. HQ 总部 Organization（M2.6 多租户最顶层） ──
  // Why: 重置后必须先有 HQ，否则下游业务表 organizationId 无法挂载、RLS 写入全部阻断；
  //   service 层禁止 UI 创建 code='HQ'，由 seed 兜底
  const hqOrg = await prisma.organization.upsert({
    where: { code: "HQ" },
    update: {},
    create: {
      code: "HQ",
      name: "本乐戏剧教育总部",
      shortName: "总部",
      type: "direct",
      status: 1,
      dataOwnership: "hq_only",
    },
  });
  console.log(`✅ HQ 总部: id=${hqOrg.id}`);

  // ── 1. 角色 ──
  const roles = [
    { name: "超级管理员", code: "super_admin", description: "拥有所有权限", sort: 0 },
    { name: "校区管理员", code: "campus_admin", description: "管理单个校区的所有业务", sort: 1 },
    { name: "课程顾问", code: "sales", description: "负责线索跟进和订单创建", sort: 2 },
    { name: "教师", code: "teacher", description: "负责排课、考勤和作业", sort: 3 },
    { name: "前台", code: "receptionist", description: "负责来访登记和信息查询", sort: 4 },
    { name: "财务", code: "finance", description: "负责支付核对和对账", sort: 5 },
  ];

  for (const role of roles) {
    await prisma.role.upsert({
      where: { code: role.code },
      update: { name: role.name, description: role.description, sort: role.sort },
      create: role,
    });
  }
  console.log(`✅ 角色: ${roles.length} 个`);

  // ── 2. admin 账号 ──
  const superAdminRole = await prisma.role.findUnique({ where: { code: "super_admin" } });
  if (!superAdminRole) throw new Error("super_admin 角色不存在");

  const hashedPw = await hash(adminPassword, 12);
  // username 已改为 partial unique（仅活跃用户唯一），upsert 不再适用，改用 findFirst + create/update
  const existingAdmin = await prisma.user.findFirst({
    where: { username: "admin", deletedAt: null },
  });
  const admin = existingAdmin
    ? await prisma.user.update({ where: { id: existingAdmin.id }, data: { passwordHash: hashedPw } })
    : await prisma.user.create({
        data: {
          nickname: "系统管理员",
          username: "admin",
          passwordHash: hashedPw,
          status: 1,
        },
      });

  // 确保 admin 拥有 super_admin 角色
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: admin.id, roleId: superAdminRole.id } },
    update: {},
    create: { userId: admin.id, roleId: superAdminRole.id },
  });
  console.log(`✅ 管理员: admin（密码已设置）`);

  console.log("\n🎉 生产种子数据完成！登录后请立即修改管理员密码。");
}

main()
  .catch((e) => {
    console.error("种子执行失败:", e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
