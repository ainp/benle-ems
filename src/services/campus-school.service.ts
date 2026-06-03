import { prisma } from "@/lib/prisma";
import { runScopedTx } from "@/lib/prisma-rls-context";
import { normalizeSchoolCity } from "@/lib/school-city";

// ========== 校区学校管理（CampusSchool） ==========

/** 查询校区已启用学校（JOIN SchoolDict） */
export async function queryCampusSchools(campusId: string) {
  return prisma.campusSchool.findMany({
    where: { campusId },
    orderBy: { sort: "asc" },
    include: {
      schoolDict: {
        select: { id: true, name: true, level: true, district: true, address: true, city: true },
      },
    },
  });
}

/** 启用学校到校区（创建 CampusSchool） */
export async function enableSchoolForCampus(campusId: string, schoolDictId: string) {
  // 自动计算 sort
  const maxRecord = await prisma.campusSchool.findFirst({
    where: { campusId },
    orderBy: { sort: "desc" },
    select: { sort: true },
  });
  const sort = (maxRecord?.sort ?? 0) + 1;

  return prisma.campusSchool.create({
    data: { campusId, schoolDictId, sort },
    include: {
      schoolDict: {
        select: { id: true, name: true, level: true, district: true, address: true, city: true },
      },
    },
  });
}

/** 禁用校区学校（删除 CampusSchool，检查学生引用） */
export async function disableSchoolForCampus(id: string) {
  const studentCount = await prisma.studentDetail.count({
    where: { campusSchoolId: id },
  });
  if (studentCount > 0) {
    throw new Error(`该学校已被 ${studentCount} 名学生使用，无法移除`);
  }
  return prisma.campusSchool.delete({ where: { id } });
}

/** 添加到字典并启用到校区（一步完成） */
export async function addToDictAndEnable(campusId: string, dictData: {
  name: string;
  level: string;
  city: string;
  district: string;
  address?: string;
}) {
  // city 归一化（去「市」后缀）：唯一字典源 = UI 导入，规范化由服务端强制
  const city = normalizeSchoolCity(dictData.city);
  return runScopedTx(async (tx) => {
    // 创建或查找字典条目：自然键 (city, name, level) 全匹配，漏 level 会在同城同名不同学段
    // （如九年一贯制「XX实验学校」既有小学又有初中）复用错学段 SchoolDict，与 importSchoolDicts 对齐
    let schoolDict = await tx.schoolDict.findFirst({
      where: { city, name: dictData.name, level: dictData.level },
    });
    if (!schoolDict) {
      schoolDict = await tx.schoolDict.create({ data: { ...dictData, city } });
    }
    // 创建 CampusSchool
    const maxRecord = await tx.campusSchool.findFirst({
      where: { campusId },
      orderBy: { sort: "desc" },
      select: { sort: true },
    });
    const sort = (maxRecord?.sort ?? 0) + 1;
    return tx.campusSchool.create({
      data: { campusId, schoolDictId: schoolDict.id, sort },
      include: {
        schoolDict: {
          select: { id: true, name: true, level: true, district: true, address: true, city: true },
        },
      },
    });
  });
}
