/**
 * POST /api/admin/backfill-schoolin-normalized
 * 一次性回填：对全量 StudentDetail 跑归一化解析
 *
 * Query: dryRun=true (默认) / false（实际写入）
 * 仅 super_admin / campus_admin 可调（settings:write 权限）
 *
 * 返回：
 *   - scanned 扫描总数
 *   - updated 实际更新数量（dryRun=false 时）
 *   - unrecognized 解析失败的学生列表（前 50 条，含 detailId/grade/schoolClass）— 供运营手动修
 */

import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, serverError } from "@/lib/api-response";
import { normalizeSchoolClass } from "@/lib/school-class-normalize";

async function handlePost(req: NextRequest, _ctx: AuthContext) {
  try {
    const dryRun = req.nextUrl.searchParams.get("dryRun") !== "false";

    // 拉全量 StudentDetail（含 student.deletedAt 用于过滤）
    const details = await prisma.studentDetail.findMany({
      where: {
        student: { deletedAt: null },
      },
      select: {
        id: true,
        studentId: true,
        grade: true,
        schoolClass: true,
        normalizedGrade: true,
        normalizedClassNo: true,
      },
    });

    const unrecognized: Array<{ studentId: string; grade: string | null; schoolClass: string | null }> = [];
    const toUpdate: Array<{ id: string; normalizedGrade: number | null; normalizedClassNo: number | null }> = [];

    for (const d of details) {
      const { normalizedGrade, normalizedClassNo } = normalizeSchoolClass({
        grade: d.grade,
        schoolClass: d.schoolClass,
      });
      const hasRawText = !!(d.grade?.trim() || d.schoolClass?.trim());
      if (hasRawText && (normalizedGrade === null || normalizedClassNo === null)) {
        unrecognized.push({ studentId: d.studentId, grade: d.grade, schoolClass: d.schoolClass });
      }
      if (d.normalizedGrade !== normalizedGrade || d.normalizedClassNo !== normalizedClassNo) {
        toUpdate.push({ id: d.id, normalizedGrade, normalizedClassNo });
      }
    }

    if (!dryRun) {
      const BATCH = 20;
      for (let i = 0; i < toUpdate.length; i += BATCH) {
        await Promise.all(
          toUpdate.slice(i, i + BATCH).map((u) =>
            prisma.studentDetail.update({
              where: { id: u.id },
              data: { normalizedGrade: u.normalizedGrade, normalizedClassNo: u.normalizedClassNo },
            }),
          ),
        );
      }
    }
    const updatedCount = toUpdate.length;

    return success({
      scanned: details.length,
      updated: dryRun ? 0 : updatedCount,
      wouldUpdate: dryRun ? updatedCount : undefined,
      unrecognizedTotal: unrecognized.length,
      unrecognizedSample: unrecognized.slice(0, 50),
      dryRun,
    });
  } catch (e) {
    return serverError(e, "回填失败");
  }
}

export const POST = withAuth(handlePost, { permission: "settings:write" });
