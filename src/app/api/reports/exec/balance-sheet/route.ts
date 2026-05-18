import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error } from "@/lib/api-response";
import { getCampusBalanceSheet } from "@/services/report-exec-balance-sheet.service";

async function handleGet(_request: NextRequest, _ctx: AuthContext) {
  try {
    const data = await getCampusBalanceSheet();
    return success(data);
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "查询学员资产负债表失败", 500);
  }
}

export const GET = withAuth(handleGet, { permission: "reports.exec:read" });
