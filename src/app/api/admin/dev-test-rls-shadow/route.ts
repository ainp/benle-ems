import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, forbidden, serverError } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";
import { collectRlsShadowFailures } from "@/lib/jobs/definitions/rls-shadow-audit";
import { reportNoContextQuery, __clearNoCtxThrottleForTest } from "@/lib/prisma-rls-context";

/**
 * POST /api/admin/dev-test-rls-shadow
 *
 * M2.6 阶段 6 — rls-shadow-audit 四项 DB 侧巡检验证（dev-only + super_admin）。
 *   ① policy/role 健康 ② 注入链路端到端冒烟 ③ null-org 黑洞 ④ deny-by-default 生效（无上下文裸连接 0 行）。
 *
 * collectRlsShadowFailures 全程 prismaTxBase 直接操作 DB 层，巡检结果只取决于 DB policy（与 ENABLE_RLS
 * flag 无关）；deny migration 应用后即可验证巡检④。空 failures = 四项全绿。
 * 仅 dev + super_admin 可调（对齐 dev-test-rls-phase1 守卫）。
 */

interface CaseResult {
  name: string;
  expected: string;
  actual: string;
  ok: boolean;
}

async function handlePost(_req: NextRequest, ctx: AuthContext) {
  const dbUrl = process.env.DATABASE_URL ?? "";
  if (dbUrl.includes("ems_prod")) {
    return forbidden("dev-only 测试端点（检测到 prod DATABASE_URL）");
  }
  if (!isSuperAdmin(ctx.roles)) {
    return forbidden("仅 super_admin 可调用");
  }

  try {
    const failures = await collectRlsShadowFailures();
    const cases: CaseResult[] = [
      {
        name: "rls-shadow-audit 四项巡检全绿（policy/role + 注入冒烟 + null-org + deny 生效）",
        expected: "0",
        actual: String(failures.length),
        ok: failures.length === 0,
      },
      // 有异常时逐条暴露 detail，便于排查（dev 全绿时此处为空）
      ...failures.map((f) => ({
        name: `异常: ${f.check}`,
        expected: "(无异常)",
        actual: f.detail,
        ok: false,
      })),
    ];

    // 第三通道埋点判定逻辑验证（reportNoContextQuery）：RLS 表 model 告警 / 非 RLS model 跳过 / raw 一律告警 / 节流
    __clearNoCtxThrottleForTest();
    const ncRls = reportNoContextQuery("Student", "findMany"); // RLS 表 model → true
    const ncNonRls = reportNoContextQuery("User", "findMany"); // 非 RLS 表 model → false
    const ncRaw = reportNoContextQuery(undefined, "$queryRaw", "SELECT * FROM payments WHERE id=1"); // raw 一律告警（不漏 raw 查 RLS 表）→ true
    const ncThrottled = reportNoContextQuery("Student", "findMany"); // 5min 内重复 → 节流 false
    cases.push(
      { name: "no-context 埋点：RLS 表 model op 告警", expected: "true", actual: String(ncRls), ok: ncRls === true },
      { name: "no-context 埋点：非 RLS 表 model 跳过（无 policy 不泄露）", expected: "false", actual: String(ncNonRls), ok: ncNonRls === false },
      { name: "no-context 埋点：raw 一律告警（不漏 raw 查 RLS 表，Codex v2 修）", expected: "true", actual: String(ncRaw), ok: ncRaw === true },
      { name: "no-context 埋点：同 model:op 5min 节流", expected: "false", actual: String(ncThrottled), ok: ncThrottled === false },
    );

    const total = cases.length;
    const passed = cases.filter((c) => c.ok).length;
    return success({
      summary: passed === total ? "rls-shadow-audit 巡检全绿" : "rls-shadow-audit 巡检有异常",
      total,
      passed,
      cases,
    });
  } catch (e) {
    return serverError(e, "rls-shadow-audit 验证异常");
  }
}

export const POST = withAuth(handlePost);
