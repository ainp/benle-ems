import { NextRequest } from "next/server";
import { PrismaClient } from "@prisma/client";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, forbidden, serverError } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";

/**
 * POST /api/admin/dev-test-rls-mechanism
 *
 * M2.6 阶段 0 — RLS 注入机制 spike（go/no-go 关卡）
 *
 * 验证「AsyncLocalStorage + Prisma $extends 数组事务自动注入」机制的 DB 层假设：
 *   场景1/2  数组事务 SET LOCAL ROLE ems_app + set_config(org) → USING 读隔离（只见本 org）
 *   场景3    数组事务 bypass → 见全量（hq / cron 路径）
 *   场景3b   裸 superuser（不切 role）见全量 → 证明「SET LOCAL ROLE 是隔离生效的前提」
 *   场景4    交互式事务内 activateOrgScope 后跨 org 写 → WITH CHECK 拦截
 *   场景5    交互式事务内读隔离同样生效
 *   场景6    连接池不泄漏：scoped 事务结束后裸 query 恢复全量（SET LOCAL 事务级）
 *   性能     scoped vs bare 延迟增量 < 50ms
 *
 * 用独立裸 PrismaClient（不带 withOrgDerivation），零污染全局单例。
 * 仅 dev + super_admin 可调。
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

  const TAG = "__M26RLS_";
  const ts = Date.now();
  const raw = new PrismaClient();
  const cases: CaseResult[] = [];
  let orgA: { id: string } | null = null;
  let orgB: { id: string } | null = null;

  // 数组事务 helper：SET LOCAL ROLE ems_app + set_config(org) + 真实 query 同一 tx/连接
  // （Prisma 官方 RLS 扩展模式：set_config(local=true) 对同 batch 后续语句生效）
  async function scopedCount(orgId: string): Promise<number> {
    const r = await raw.$transaction([
      raw.$executeRawUnsafe(`SET LOCAL ROLE ems_app`),
      raw.$executeRawUnsafe(
        `SELECT set_config('app.enforce_rls','true',true), set_config('app.current_org_id',$1,true)`,
        orgId,
      ),
      raw.student.count({ where: { name: { startsWith: TAG } } }),
    ]);
    return r[r.length - 1] as number;
  }

  async function bypassCount(): Promise<number> {
    const r = await raw.$transaction([
      raw.$executeRawUnsafe(`SET LOCAL ROLE ems_app`),
      raw.$executeRawUnsafe(
        `SELECT set_config('app.enforce_rls','true',true), set_config('app.bypass_rls','true',true)`,
      ),
      raw.student.count({ where: { name: { startsWith: TAG } } }),
    ]);
    return r[r.length - 1] as number;
  }

  try {
    orgA = await raw.organization.create({
      data: { name: `${TAG}OrgA_${ts}`, code: `${TAG}A_${ts}`, type: "franchisee", status: 1 },
      select: { id: true },
    });
    orgB = await raw.organization.create({
      data: { name: `${TAG}OrgB_${ts}`, code: `${TAG}B_${ts}`, type: "franchisee", status: 1 },
      select: { id: true },
    });

    // 2 student 行（裸 superuser 建 fixture，RLS fail-open 不拦）
    await raw.$executeRawUnsafe(
      `INSERT INTO students (id,name,"updatedAt","organizationId") VALUES ($1,$2,now(),$3)`,
      `${TAG}sa_${ts}`, `${TAG}A`, orgA.id,
    );
    await raw.$executeRawUnsafe(
      `INSERT INTO students (id,name,"updatedAt","organizationId") VALUES ($1,$2,now(),$3)`,
      `${TAG}sb_${ts}`, `${TAG}B`, orgB.id,
    );

    const tagWhere = { name: { startsWith: TAG } };

    // 场景1：scoped(orgA) → 只见 1
    const cntA = await scopedCount(orgA.id);
    cases.push({ name: "场景1 数组事务 scope=orgA 只见自己 1 行（USING 读隔离）", expected: "1", actual: String(cntA), ok: cntA === 1 });

    // 场景2：scoped(orgB) → 只见 1
    const cntB = await scopedCount(orgB.id);
    cases.push({ name: "场景2 数组事务 scope=orgB 只见自己 1 行", expected: "1", actual: String(cntB), ok: cntB === 1 });

    // 场景3：bypass → 见全部 2
    const cntBypass = await bypassCount();
    cases.push({ name: "场景3 数组事务 bypass 见全部 2 行（hq/cron 路径）", expected: "2", actual: String(cntBypass), ok: cntBypass === 2 });

    // 场景3b：裸 superuser 不切 role → 见全部 2（证明 SET LOCAL ROLE 是隔离前提）
    const cntSuper = await raw.student.count({ where: tagWhere });
    cases.push({ name: "场景3b 裸 superuser 不切 role 见全部 2（故必须 SET ROLE ems_app）", expected: "2", actual: String(cntSuper), ok: cntSuper === 2 });

    // 场景4：交互事务内 scope=orgA 跨 org 写 orgB → WITH CHECK 拦截
    let blocked = false;
    let blockErr = "";
    try {
      await raw.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ems_app`);
        await tx.$executeRawUnsafe(
          `SELECT set_config('app.enforce_rls','true',true), set_config('app.current_org_id',$1,true)`,
          orgA!.id,
        );
        await tx.$executeRawUnsafe(
          `INSERT INTO students (id,name,"updatedAt","organizationId") VALUES ($1,$2,now(),$3)`,
          `${TAG}xw_${ts}`, `${TAG}XW`, orgB!.id,
        );
      });
    } catch (e) {
      blocked = true;
      blockErr = e instanceof Error ? e.message.slice(0, 60) : "";
    }
    cases.push({ name: `场景4 交互事务 scope=orgA 写 orgB 被 WITH CHECK 拦（${blockErr}）`, expected: "blocked=true", actual: `blocked=${blocked}`, ok: blocked === true });

    // 场景5：交互事务内 scope=orgA 读 → 只见 1
    let txReadCount = -1;
    await raw.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE ems_app`);
      await tx.$executeRawUnsafe(
        `SELECT set_config('app.enforce_rls','true',true), set_config('app.current_org_id',$1,true)`,
        orgA!.id,
      );
      txReadCount = await tx.student.count({ where: tagWhere });
    });
    cases.push({ name: "场景5 交互事务内 scope=orgA 读只见 1 行", expected: "1", actual: String(txReadCount), ok: txReadCount === 1 });

    // 场景6：连接池不泄漏 — scoped 事务后裸 query 恢复全量（SET LOCAL 事务级，连接归还不残留）
    await scopedCount(orgA.id); // 触发一次 SET LOCAL ROLE
    const cntAfter = await raw.student.count({ where: tagWhere });
    cases.push({ name: "场景6 scoped 事务后裸 query 恢复全量 2（SET LOCAL 不泄漏连接池）", expected: "2", actual: String(cntAfter), ok: cntAfter === 2 });

    // 性能：scoped vs bare 延迟（各 10 次取均值）
    const t0 = Date.now();
    for (let i = 0; i < 10; i++) await raw.student.count({ where: tagWhere });
    const bareMs = (Date.now() - t0) / 10;
    const t1 = Date.now();
    for (let i = 0; i < 10; i++) await scopedCount(orgA.id);
    const scopedMs = (Date.now() - t1) / 10;
    const deltaMs = scopedMs - bareMs;
    cases.push({ name: `性能 scoped ${scopedMs.toFixed(1)}ms / bare ${bareMs.toFixed(1)}ms 增量 < 50ms`, expected: "<50ms", actual: `+${deltaMs.toFixed(1)}ms`, ok: deltaMs < 50 });

    const total = cases.length;
    const passed = cases.filter((c) => c.ok).length;
    return success({ summary: "M2.6 阶段0 RLS 机制 spike", cases, total, passed, allOk: passed === total });
  } catch (e) {
    return serverError(e, "spike 失败");
  } finally {
    // 清理（裸 superuser 删，RLS fail-open 不拦）
    await raw.student.deleteMany({ where: { name: { startsWith: TAG } } }).catch(() => {});
    if (orgA) await raw.organization.delete({ where: { id: orgA.id } }).catch(() => {});
    if (orgB) await raw.organization.delete({ where: { id: orgB.id } }).catch(() => {});
    await raw.$disconnect();
  }
}

export const POST = withAuth(handlePost, { permission: "settings:write" });
