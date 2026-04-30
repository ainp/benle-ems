import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";

/**
 * GET /api/holidays/years
 * 返回当前可选的年份列表 = 已导入到 holidays 表的年份 ∪ 已加载的预设源年份 ∪ 当前年/上一年/下一年
 */
async function handleGet(_req: NextRequest, _ctx: AuthContext) {
  try {
    const [holidayYears, presetYears] = await Promise.all([
      prisma.holiday.findMany({
        where: { deletedAt: null },
        select: { year: true },
        distinct: ["year"],
      }),
      prisma.holidayPresetSource.findMany({
        select: { year: true },
      }),
    ]);
    const cur = new Date().getFullYear();
    const set = new Set<number>([cur - 1, cur, cur + 1]);
    holidayYears.forEach((h) => set.add(h.year));
    presetYears.forEach((p) => set.add(p.year));
    const years = [...set].sort((a, b) => a - b);
    return success(years);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", msg, 500);
  }
}

export const GET = withAuth(handleGet);
