import { prisma } from "@/lib/prisma";
import type { HolidayPreset } from "@/lib/holiday-presets";
import type { CreateHolidayInput, UpdateHolidayInput } from "@/schemas/holiday";
import { parseDateUTC } from "@/lib/date-utils";
import { assertCampusOrgAccess, type OrgScopeInput } from "@/lib/org-scope";
import { scanHolidayConflicts } from "./holiday-conflict.service";

/**
 * Holiday 无 organizationId 直列 → 写守卫走 campus.organizationId 嵌套。
 * 受限用户仅能操作「本 org 校区私有假期」；全局假期（campusId=null）无 campus 关系，
 * 此条件天然不匹配 → 受限用户不可改/删全局假期（全局假期影响所有 org，仅 orgScopeAll 可碰）。
 */
function holidayWriteOrgWhere(orgScope: OrgScopeInput): Record<string, unknown> {
  if (orgScope.orgScopeAll) return {};
  const orgIds = orgScope.orgIds.length > 0 ? orgScope.orgIds : ["__NO_ORG__"];
  return { campus: { organizationId: { in: orgIds } } };
}

/** 查询假期列表（campusId 传值时同时返回全局假期；受限用户仅见本 org 校区私有 + 全局假期） */
export async function queryHolidays(orgScope: OrgScopeInput, params?: { year?: number; campusId?: string }) {
  const where: Record<string, unknown> = { deletedAt: null };
  if (params?.year) where.year = params.year;

  // campusId 过滤与 org 边界都是 OR 形态，必须各自装进 AND 数组（同 key 直接赋值会互相覆盖）
  const and: Record<string, unknown>[] = [];
  if (params?.campusId) {
    and.push({ OR: [{ campusId: params.campusId }, { campusId: null }] });
  }
  // org 边界：受限用户仅见「本 org 校区私有假期 + 全局假期(campusId=null)」；orgScopeAll 直通。
  // 即便受限用户探测他人 org 的 campusId，AND 叠加后交集只剩全局假期 → fail-safe 不泄露他人私有
  if (!orgScope.orgScopeAll) {
    const orgIds = orgScope.orgIds.length > 0 ? orgScope.orgIds : ["__NO_ORG__"];
    and.push({ OR: [{ campus: { organizationId: { in: orgIds } } }, { campusId: null }] });
  }
  if (and.length > 0) where.AND = and;

  return prisma.holiday.findMany({
    where,
    orderBy: [{ startDate: "asc" }, { level: "asc" }, { sort: "asc" }],
    include: { campus: { select: { id: true, name: true } } },
  });
}

/** 创建假期 */
export async function createHoliday(input: CreateHolidayInput, orgScope: OrgScopeInput) {
  // 入口守卫：指定校区时校验 campusId 归属可见 org；未指定（全局假期）仅 orgScopeAll 可创建
  if (input.campusId) {
    await assertCampusOrgAccess(orgScope, input.campusId);
  } else if (!orgScope.orgScopeAll) {
    throw new Error("无权创建全局假期");
  }
  return prisma.holiday.create({
    data: {
      name: input.name,
      startDate: parseDateUTC(input.startDate),
      endDate: parseDateUTC(input.endDate),
      level: input.level,
      year: input.year,
      campusId: input.campusId || null,
      remark: input.remark,
      sort: input.sort ?? 0,
      status: input.status ?? 1,
    },
  });
}

/** 更新假期 */
export async function updateHoliday(id: string, data: UpdateHolidayInput, orgScope: OrgScopeInput) {
  // 入口守卫：目标假期必须在可见范围（受限用户仅本 org 校区私有；全局假期不可改）
  const existing = await prisma.holiday.findFirst({
    where: { id, deletedAt: null, ...holidayWriteOrgWhere(orgScope) },
    select: { id: true },
  });
  if (!existing) throw new Error("假期不存在");
  // 若迁移到其他校区，校验新 campusId 归属可见 org（堵改 campusId 把假期挪到他人 org）
  if (data.campusId) await assertCampusOrgAccess(orgScope, data.campusId);

  const updateData: Record<string, unknown> = { ...data };
  if (data.startDate) updateData.startDate = parseDateUTC(data.startDate);
  if (data.endDate) updateData.endDate = parseDateUTC(data.endDate);
  if (data.campusId === null || data.campusId === undefined) {
    updateData.campusId = data.campusId ?? undefined;
  }
  return prisma.holiday.update({ where: { id }, data: updateData });
}

/** 删除假期（软删除） */
export async function deleteHoliday(id: string, orgScope: OrgScopeInput) {
  // 入口守卫：目标假期必须在可见范围（受限用户仅本 org 校区私有；全局假期不可删）
  const existing = await prisma.holiday.findFirst({
    where: { id, deletedAt: null, ...holidayWriteOrgWhere(orgScope) },
    select: { id: true },
  });
  if (!existing) throw new Error("假期不存在");
  return prisma.holiday.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

/** 从 DB 读取某年的预设源数据 */
export async function getPresetsByYear(year: number): Promise<HolidayPreset[] | null> {
  const row = await prisma.holidayPresetSource.findUnique({
    where: { year },
    select: { data: true },
  });
  if (!row) return null;
  return Array.isArray(row.data) ? (row.data as unknown as HolidayPreset[]) : null;
}

/** 列出已加载预设的年份 */
export async function getAvailablePresetYears(): Promise<number[]> {
  const rows = await prisma.holidayPresetSource.findMany({
    select: { year: true },
    orderBy: { year: "asc" },
  });
  return rows.map((r) => r.year);
}

/** 批量导入预设假期。items 可指定每个名称的级别覆盖（便于前端在导入前调整） */
export async function importPresetHolidays(
  year: number,
  orgScope: OrgScopeInput,
  campusId?: string | null,
  items?: { name: string; level?: 1 | 2 }[],
) {
  // 入口守卫：指定校区时校验 campusId 归属可见 org（堵 campus_admin 传他人 org campusId 创建校区私有假期）
  if (campusId) await assertCampusOrgAccess(orgScope, campusId);

  const presets = await getPresetsByYear(year);
  if (!presets) throw new Error(`暂无 ${year} 年的假期预设数据，请先在"预设数据源"中拉取`);

  // items 为空 → 全部导入；否则按 name 过滤并覆盖 level
  const overrideMap = new Map<string, 1 | 2>();
  if (items && items.length > 0) {
    for (const it of items) {
      if (it.level === 1 || it.level === 2) overrideMap.set(it.name, it.level);
      else overrideMap.set(it.name, presets.find((p) => p.name === it.name)?.level ?? 2);
    }
  }
  const toImport = items && items.length > 0
    ? presets.filter((p) => overrideMap.has(p.name))
    : presets;

  if (toImport.length === 0) throw new Error("没有选择要导入的假期");

  let imported = 0;
  for (const p of toImport) {
    // 去重键 = name + startDate + endDate + campusId（同名不同日期的调休补班需各自导入）
    const exists = await prisma.holiday.findFirst({
      where: {
        name: p.name,
        startDate: parseDateUTC(p.startDate),
        endDate: parseDateUTC(p.endDate),
        campusId: campusId || null,
        deletedAt: null,
      },
    });
    if (exists) continue;

    await prisma.holiday.create({
      data: {
        name: p.name,
        startDate: parseDateUTC(p.startDate),
        endDate: parseDateUTC(p.endDate),
        level: overrideMap.get(p.name) ?? p.level,
        year,
        campusId: campusId || null,
        remark: p.remark,
        sort: imported,
      },
    });
    imported++;
  }

  // 后置：扫描冲突（导入新假期可能命中既有未开始排课）
  const conflicts = imported > 0 ? await scanHolidayConflicts(orgScope, { year }) : [];

  return { imported, total: toImport.length, conflictCount: conflicts.length };
}

/**
 * 已加载假期数据的"截止边界"：
 * 返回 holidays 表中**最大年份的 12-31**（按全局假期 + 指定校区假期）。
 *
 * 为什么用"最大年份的 12/31"而不是"最大 endDate"：
 *   max(endDate) 通常落在 10 月（国庆补班），但 10/11~12/31 这段也是已知"无假期"，
 *   不能误判为"超出已公布范围"。所以按"已加载完该年份"语义，用年末为界。
 */
export async function getHolidayKnownUntil(campusId?: string): Promise<Date | null> {
  const where: Record<string, unknown> = { deletedAt: null, status: 1 };
  if (campusId) {
    where.OR = [{ campusId }, { campusId: null }];
  } else {
    where.campusId = null;
  }
  const max = await prisma.holiday.aggregate({
    where,
    _max: { year: true },
  });
  if (max._max.year == null) return null;
  return new Date(Date.UTC(max._max.year, 11, 31)); // YYYY-12-31 UTC
}

/** 核心：检查某日期是否命中假期，返回命中列表（按 level ASC，最严格优先） */
export async function checkDateHolidays(
  date: string,
  campusId?: string
): Promise<{ level: number; name: string; id: string }[]> {
  const d = parseDateUTC(date);
  const where: Record<string, unknown> = {
    deletedAt: null,
    status: 1,
    startDate: { lte: d },
    endDate: { gte: d },
  };
  if (campusId) {
    where.OR = [{ campusId }, { campusId: null }];
  } else {
    where.campusId = null;
  }
  const holidays = await prisma.holiday.findMany({
    where,
    select: { id: true, name: true, level: true },
    orderBy: { level: "asc" },
  });
  return holidays;
}
