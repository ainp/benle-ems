/**
 * 02_students - 学生数据迁移
 * 依赖: 01_system (Campus, User)
 * 迁移: Student, StudentDetail, StudentFace, MemberUser
 */

import {
  prisma, createLegacyPool, batchProcess,
  msToDate, deletedToDeletedAt,
} from "./utils";

async function main() {
  const pool = await createLegacyPool();

  // ===== 1. 学生基础信息 (student_info → Student) =====
  console.log("\n===== 迁移学生 =====");
  await batchProcess({
    pool,
    query: `SELECT si.*, sd.address, sd.birthday, sd.school, sd.grade, sd.id_no
            FROM student_info si
            LEFT JOIN student_detail sd ON si.id = sd.student_id
            WHERE si.tenant_id = 1
            ORDER BY si.id ASC`,
    label: "学生",
    processor: async (rows: any[]) => {
      for (const s of rows) {
        // 根据 dept_id 查找校区
        const campus = s.dept_id
          ? await prisma.campus.findFirst({ where: {} }) // TODO: 通过映射查找
          : null;

        await prisma.student.create({
          data: {
            name: s.name || "未命名",
            gender: s.gender ?? 0,
            mobile: s.mobile || null,
            parentName: s.parent_name || null,
            parentMobile: s.parent_mobile || null,
            campusId: campus?.id,
            birthday: s.birthday ? msToDate(s.birthday) : null,
            source: s.source ?? 0,
            remark: s.remark || null,
            deletedAt: deletedToDeletedAt(s.deleted),
            createdAt: msToDate(s.create_time) ?? new Date(),
            updatedAt: msToDate(s.update_time) ?? new Date(),
            // StudentDetail 字段合并
            detail: s.address || s.school || s.grade || s.id_no ? {
              create: {
                address: s.address || null,
                school: s.school || null,
                grade: s.grade || null,
                idNo: s.id_no || null,
              },
            } : undefined,
          },
        });
      }
    },
  });

  // ===== 2. 人脸数据 (student_info.face_* → StudentFace) =====
  console.log("\n===== 迁移人脸数据 =====");
  const [faceRows] = await pool.query<any[]>(
    `SELECT id, face_url, face_feature FROM student_info
     WHERE tenant_id = 1 AND face_url IS NOT NULL AND face_url != ''
     ORDER BY id ASC`
  );
  let faceCount = 0;
  for (const f of faceRows) {
    const student = await prisma.student.findFirst({ where: {} }); // TODO: 通过映射
    if (student) {
      try {
        await prisma.studentFace.create({
          data: {
            studentId: student.id,
            faceUrl: f.face_url,
            faceFeature: f.face_feature || null,
          },
        });
        faceCount++;
      } catch { /* 跳过 */ }
    }
  }
  console.log(`  已迁移 ${faceCount} 条人脸数据`);

  // ===== 3. 会员用户 (member_user → MemberUser) =====
  console.log("\n===== 迁移会员用户 =====");
  await batchProcess({
    pool,
    query: "SELECT * FROM member_user WHERE tenant_id = 1 ORDER BY id ASC",
    label: "会员",
    processor: async (rows: any[]) => {
      await prisma.memberUser.createMany({
        data: rows.map((m) => ({
          mobile: m.mobile || "",
          nickname: m.nickname || null,
          avatar: m.avatar || null,
          openid: m.openid || null,
          status: m.status ?? 1,
          deletedAt: deletedToDeletedAt(m.deleted),
          createdAt: msToDate(m.create_time) ?? new Date(),
        })),
        skipDuplicates: true,
      });
    },
  });

  await pool.end();
  console.log("\n✅ 02_students 迁移完成");
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
