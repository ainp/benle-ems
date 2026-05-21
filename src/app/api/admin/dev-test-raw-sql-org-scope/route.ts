import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, forbidden, serverError } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";
import { getCampusBalanceSheet } from "@/services/report-exec-balance-sheet.service";
import { getRevenueTimeline } from "@/services/report-exec.service";
import { listSchools } from "@/services/schoolin.service";

/**
 * POST /api/admin/dev-test-raw-sql-org-scope
 *
 * M2.2-ii raw SQL scope 验证（仅 dev + super_admin）：
 *   - balance-sheet：baseline（orgScopeAll=true）== HQ-only / fake → 空
 *   - revenue-timeline：同上
 *   - schoolin schools：同上
 *
 * 单租户期 orgScopeAll=true 与 orgIds=[HQ.id] 结果应完全一致。
 */

interface CaseResult { name: string; expected: string; actual: string; ok: boolean }

async function handlePost(_req: NextRequest, ctx: AuthContext) {
  const dbUrl = process.env.DATABASE_URL ?? "";
  if (dbUrl.includes("ems_prod")) return forbidden("dev-only 测试端点");
  if (!isSuperAdmin(ctx.roles)) return forbidden("仅 super_admin 可调用");

  const cases: CaseResult[] = [];
  try {
    const hq = await prisma.organization.findUnique({ where: { code: "HQ" } });
    if (!hq) return success({ cases: [{ name: "no-hq", expected: "HQ", actual: "null", ok: false }], total: 1, passed: 0, allOk: false });

    const all = { orgIds: [], orgScopeAll: true };
    const hqOnly = { orgIds: [hq.id], orgScopeAll: false };
    const fake = { orgIds: ["fake-org-id-xxx"], orgScopeAll: false };

    // ===== balance-sheet =====
    const bsAll = await getCampusBalanceSheet(undefined, all);
    const bsHq = await getCampusBalanceSheet(undefined, hqOnly);
    const bsFake = await getCampusBalanceSheet(undefined, fake);
    cases.push({ name: "balance-sheet rows: all == hq", expected: String(bsAll.length), actual: String(bsHq.length), ok: bsAll.length === bsHq.length });
    cases.push({ name: "balance-sheet rows: fake === 0", expected: "0", actual: String(bsFake.length), ok: bsFake.length === 0 });

    // ===== revenue-timeline =====
    const monthAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const now = new Date();
    const tlRange = { from: monthAgo, to: now };
    const tlAll = await getRevenueTimeline(tlRange, undefined, all);
    const tlHq = await getRevenueTimeline(tlRange, undefined, hqOnly);
    const tlFake = await getRevenueTimeline(tlRange, undefined, fake);
    cases.push({ name: "revenue-timeline rows: all == hq", expected: String(tlAll.length), actual: String(tlHq.length), ok: tlAll.length === tlHq.length });
    cases.push({ name: "revenue-timeline rows: fake === 0", expected: "0", actual: String(tlFake.length), ok: tlFake.length === 0 });

    // 数值一致性
    const sumAll = tlAll.reduce((s, r) => s + r.earned, 0);
    const sumHq = tlHq.reduce((s, r) => s + r.earned, 0);
    cases.push({ name: "revenue-timeline sum(earned): all == hq", expected: String(sumAll), actual: String(sumHq), ok: sumAll === sumHq });

    // ===== schoolin listSchools =====
    const ssAll = await listSchools({ userCampusIds: [], page: 1, pageSize: 5, orgScope: all });
    const ssHq = await listSchools({ userCampusIds: [], page: 1, pageSize: 5, orgScope: hqOnly });
    const ssFake = await listSchools({ userCampusIds: [], page: 1, pageSize: 5, orgScope: fake });
    cases.push({ name: "schools.total: all == hq", expected: String(ssAll.total), actual: String(ssHq.total), ok: ssAll.total === ssHq.total });
    // schools 数据本身不受 orgScope 影响（SchoolDict 是全局字典），但 studentCount 应该受影响
    // fake scope 下所有 studentCount 应该是 0
    const fakeNonZero = ssFake.data.filter((s) => s.studentCount > 0).length;
    cases.push({ name: "schools.studentCount: fake 全部 0", expected: "0 非零项", actual: `${fakeNonZero} 非零项`, ok: fakeNonZero === 0 });

    const total = cases.length;
    const passed = cases.filter((c) => c.ok).length;
    return success({ cases, total, passed, allOk: passed === total, hqId: hq.id });
  } catch (e) {
    return serverError(e, "测试失败");
  }
}

export const POST = withAuth(handlePost, { permission: "settings:write" });
