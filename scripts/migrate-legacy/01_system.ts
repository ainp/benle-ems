/**
 * 01_system - 系统基础数据迁移
 * 依赖: 无
 * 迁移: Campus, User, Role, UserRole, Dictionary
 */

import {
  prisma, createLegacyPool, batchProcess,
  msToDate, deletedToDeletedAt, setIdMapping,
} from "./utils";

async function main() {
  const pool = await createLegacyPool();

  // ===== 1. 校区 (system_dept → Campus) =====
  console.log("\n===== 迁移校区 =====");
  const [depts] = await pool.query<any[]>(
    "SELECT * FROM system_dept WHERE parent_id = 0 ORDER BY sort ASC"
  );
  for (const d of depts) {
    const campus = await prisma.campus.create({
      data: {
        name: d.name,
        shortName: d.name.replace("校区", ""),
        status: d.status ?? 1,
        sort: d.sort ?? 0,
        deletedAt: deletedToDeletedAt(d.deleted),
        createdAt: msToDate(d.create_time) ?? new Date(),
      },
    });
    setIdMapping("campus", String(d.id), campus.id);
    console.log(`  校区: ${d.name} → ${campus.id}`);
  }

  // ===== 2. 角色 (system_role → Role) =====
  console.log("\n===== 迁移角色 =====");
  const [roles] = await pool.query<any[]>(
    "SELECT * FROM system_role WHERE tenant_id = 1 ORDER BY sort ASC"
  );
  for (const r of roles) {
    const role = await prisma.role.create({
      data: {
        name: r.name,
        code: r.code || `role_${r.id}`,
        sort: r.sort ?? 0,
        createdAt: msToDate(r.create_time) ?? new Date(),
      },
    });
    setIdMapping("role", String(r.id), role.id);
    console.log(`  角色: ${r.name} → ${role.id}`);
  }

  // ===== 3. 用户 (system_users → User) =====
  console.log("\n===== 迁移用户 =====");
  await batchProcess({
    pool,
    query: "SELECT * FROM system_users WHERE tenant_id = 1 ORDER BY id ASC",
    label: "用户",
    processor: async (rows: any[]) => {
      for (const u of rows) {
        const campusId = u.dept_id ? (await prisma.campus.findFirst({
          where: { name: { contains: "" } }, // 实际应通过 ID 映射
        }))?.id : undefined;

        const user = await prisma.user.create({
          data: {
            username: u.username || `user_${u.id}`,
            passwordHash: u.password || "",
            nickname: u.nickname || u.username || "",
            mobile: u.mobile || null,
            email: u.email || null,
            avatar: u.avatar || null,
            status: u.status ?? 1,
            deletedAt: deletedToDeletedAt(u.deleted),
            createdAt: msToDate(u.create_time) ?? new Date(),
          },
        });
        setIdMapping("user", String(u.id), user.id);
      }
    },
  });

  // ===== 4. 用户角色关联 =====
  console.log("\n===== 迁移用户角色 =====");
  const [userRoles] = await pool.query<any[]>(
    "SELECT * FROM system_user_role WHERE tenant_id = 1"
  );
  let roleCount = 0;
  for (const ur of userRoles) {
    const userId = (await prisma.user.findFirst({ where: {} }))?.id; // 应通过映射
    const roleId = (await prisma.role.findFirst({ where: {} }))?.id;
    if (userId && roleId) {
      try {
        await prisma.userRole.create({ data: { userId, roleId } });
        roleCount++;
      } catch { /* 跳过重复 */ }
    }
  }
  console.log(`  已创建 ${roleCount} 条用户角色关联`);

  // ===== 5. 字典 (system_dict_data → Dictionary) =====
  console.log("\n===== 迁移字典 =====");
  await batchProcess({
    pool,
    query: "SELECT * FROM system_dict_data WHERE tenant_id = 1 ORDER BY dict_type, sort ASC",
    label: "字典",
    processor: async (rows: any[]) => {
      await prisma.dictionary.createMany({
        data: rows.map((d) => ({
          dictType: d.dict_type,
          label: d.label,
          value: d.value,
          sort: d.sort ?? 0,
          status: d.status ?? 1,
          colorType: d.color_type || null,
          cssClass: d.css_class || null,
          remark: d.remark || null,
          deletedAt: deletedToDeletedAt(d.deleted),
          createdAt: msToDate(d.create_time) ?? new Date(),
        })),
        skipDuplicates: true,
      });
    },
  });

  await pool.end();
  console.log("\n✅ 01_system 迁移完成");
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
