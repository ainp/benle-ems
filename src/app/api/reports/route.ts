import { NextRequest } from "next/server";
import {
  getDashboardStats,
  getLeadFunnelStats,
  getOrderStatusStats,
  getAttendanceStats,
  getRemedialStats,
} from "@/services/report.service";
import { success, error } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";

/** GET /api/reports — 获取报表数据 */
async function handleGet(request: NextRequest, _ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const campusId = sp.get("campusId") || undefined;

    const [dashboard, leadFunnel, orderStatus, attendance, remedialStats] = await Promise.all([
      getDashboardStats(campusId),
      getLeadFunnelStats(campusId),
      getOrderStatusStats(campusId),
      getAttendanceStats(campusId),
      getRemedialStats(campusId),
    ]);

    return success({
      dashboard,
      leadFunnel,
      orderStatus,
      attendance,
      remedialStats,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "获取报表失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "reports:read" });
