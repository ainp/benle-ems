import { prisma } from "@/lib/prisma";
import { normalizeSchoolCity } from "@/lib/school-city";

// ========== 学校字典 ==========

export async function querySchoolDicts(params: {
  keyword?: string;
  city?: string;
  district?: string;
  level?: string;
  page: number;
  pageSize: number;
}) {
  const { keyword, city, district, level, page, pageSize } = params;
  const where: Record<string, unknown> = { status: 1 };
  if (city) where.city = city;
  if (district) where.district = district;
  if (level) where.level = level;
  if (keyword) where.name = { contains: keyword, mode: "insensitive" };
  const skip = (page - 1) * pageSize;

  const [data, total] = await Promise.all([
    prisma.schoolDict.findMany({ where, orderBy: { sort: "asc" }, skip, take: pageSize }),
    prisma.schoolDict.count({ where }),
  ]);

  return { data, total, page, pageSize };
}

/** 获取学校字典中所有城市列表（去重） */
export async function getSchoolDictCities() {
  const result = await prisma.schoolDict.findMany({
    where: { status: 1 },
    select: { city: true },
    distinct: ["city"],
    orderBy: { city: "asc" },
  });
  return result.map((r) => r.city);
}

/** 获取指定城市的区划列表（去重） */
export async function getSchoolDictDistricts(city: string) {
  const result = await prisma.schoolDict.findMany({
    where: { city, status: 1 },
    select: { district: true },
    distinct: ["district"],
    orderBy: { district: "asc" },
  });
  return result.map((r) => r.district);
}

export async function createSchoolDict(data: {
  name: string;
  level: string;
  city: string;
  district: string;
  address?: string;
}) {
  // city 归一化（去「市」后缀）：唯一字典源 = UI 导入，规范化由服务端强制
  return prisma.schoolDict.create({ data: { ...data, city: normalizeSchoolCity(data.city) } });
}

export async function updateSchoolDict(id: string, data: {
  name?: string;
  level?: string;
  district?: string;
  address?: string;
}) {
  return prisma.schoolDict.update({ where: { id }, data });
}

export async function deleteSchoolDict(id: string) {
  // 检查是否被校区引用
  const campusSchoolCount = await prisma.campusSchool.count({
    where: { schoolDictId: id },
  });
  if (campusSchoolCount > 0) {
    throw new Error(`该字典条目已被 ${campusSchoolCount} 个校区使用，无法删除`);
  }
  return prisma.schoolDict.delete({ where: { id } });
}

/** 批量导入学校字典，按 (city, name, level) 去重 */
export async function importSchoolDicts(rows: Array<{
  name: string;
  level: string;
  city: string;
  district: string;
  address?: string;
}>) {
  let inserted = 0;
  let skipped = 0;
  const errors: string[] = [];

  for (const row of rows) {
    try {
      // city 归一化（去「市」后缀）：查重与写入统一用归一化形态，与迁移匹配键 (city,name,level) 对齐
      const city = normalizeSchoolCity(row.city);
      const existing = await prisma.schoolDict.findFirst({
        where: { city, name: row.name, level: row.level },
      });
      if (existing) {
        skipped++;
        continue;
      }
      await prisma.schoolDict.create({ data: { ...row, city } });
      inserted++;
    } catch (e) {
      errors.push(`${row.name}: ${e instanceof Error ? e.message : "未知错误"}`);
    }
  }

  return { inserted, skipped, errors };
}

// ========== 字典管理 ==========

export async function queryDictionaries(params: { type?: string; page: number; pageSize: number }) {
  const { type, page, pageSize } = params;
  const where: Record<string, unknown> = {};
  if (type) where.dictType = type;
  const skip = (page - 1) * pageSize;

  const [data, total] = await Promise.all([
    prisma.dictionary.findMany({
      where,
      orderBy: [{ dictType: "asc" }, { sort: "asc" }],
      skip,
      take: pageSize,
    }),
    prisma.dictionary.count({ where }),
  ]);

  return { data, total, page, pageSize };
}
