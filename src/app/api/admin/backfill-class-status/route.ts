import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/api-response";
import { computeClassActiveStatus } from "@/services/class.service";

/**
 * POST /api/admin/backfill-class-status
 * 历史数据回填：把 status=0(待开课) 但已存在至少 1 节 schedule.status=1 已点名的班级
 * 按 maxStudent 判断推进到 status=1(开课有座) 或 status=2(开课无座)。
 */
async function handlePost(_req: NextRequest, _ctx: AuthContext) {
  try {
    const candidates = await prisma.class.findMany({
      where: {
        status: 0,
        schedules: { some: { status: 1 } },
      },
      select: { id: true, no: true, name: true, maxStudent: true },
    });

    const grouped = await prisma.classStudent.groupBy({
      by: ["classId"],
      where: { classId: { in: candidates.map((c) => c.id) }, status: 1 },
      _count: { _all: true },
    });
    const enrolledMap = new Map(grouped.map((g) => [g.classId, g._count._all]));

    const plans = candidates.map((c) => {
      const enrolled = enrolledMap.get(c.id) ?? 0;
      return { c, enrolled, toStatus: computeClassActiveStatus(c.maxStudent, enrolled) };
    });

    await Promise.all(
      plans.map((p) =>
        prisma.class.update({ where: { id: p.c.id }, data: { status: p.toStatus } }),
      ),
    );

    return success({
      scanned: candidates.length,
      updated: plans.length,
      classes: plans.map((p) => ({
        no: p.c.no,
        name: p.c.name,
        toStatus: p.toStatus,
        enrolled: p.enrolled,
        maxStudent: p.c.maxStudent,
      })),
    });
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "回填失败", 500);
  }
}

export const POST = withAuth(handlePost, { permission: "settings:write" });
