import { NextRequest } from "next/server";
import { PrismaClient, Prisma } from "@prisma/client";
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
  // M2.6 阶段 7：raw 走 DIRECT_URL（superuser），保留"裸 superuser 建测试数据 / 测旁路"语义
  const raw = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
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

    // ===== $extends 真实路径验证（阶段 1 实际要用的注入层；go/no-go 核心）=====
    // 模拟 AsyncLocalStorage：阶段 1 用 als.getStore()，spike 用闭包变量
    let mockCtx: { orgId: string; bypass: boolean } | null = null;
    const ext = raw.$extends({
      query: {
        async $allOperations({ args, query }) {
          const c = mockCtx;
          if (!c) return query(args); // 无上下文 = 直通（cron 显式 bypass）
          const configOp = c.bypass
            ? raw.$executeRawUnsafe(`SELECT set_config('app.enforce_rls','true',true), set_config('app.bypass_rls','true',true)`)
            : raw.$executeRawUnsafe(`SELECT set_config('app.enforce_rls','true',true), set_config('app.current_org_id',$1,true)`, c.orgId);
          const r = await raw.$transaction([
            raw.$executeRawUnsafe(`SET LOCAL ROLE ems_app`),
            configOp,
            query(args) as unknown as Prisma.PrismaPromise<unknown>,
          ]);
          return r[r.length - 1];
        },
      },
    });

    // 场景7：$extends 自动注入读隔离（mockCtx=orgA）→ 只见 1
    mockCtx = { orgId: orgA.id, bypass: false };
    const extA = await ext.student.count({ where: tagWhere });
    cases.push({ name: "场景7 $extends 自动注入 scope=orgA 只见 1（query(args) 入数组事务可行）", expected: "1", actual: String(extA), ok: extA === 1 });

    // 场景8：$extends 切 orgB → 只见 1
    mockCtx = { orgId: orgB.id, bypass: false };
    const extB = await ext.student.count({ where: tagWhere });
    cases.push({ name: "场景8 $extends 切 scope=orgB 只见 1", expected: "1", actual: String(extB), ok: extB === 1 });

    // 场景9：$extends bypass → 见全部 2
    mockCtx = { orgId: "", bypass: true };
    const extBypass = await ext.student.count({ where: tagWhere });
    cases.push({ name: "场景9 $extends bypass 见全部 2", expected: "2", actual: String(extBypass), ok: extBypass === 2 });

    // 场景10：$extends 无上下文（mockCtx=null）直通 → 裸 superuser 见全部 2
    mockCtx = null;
    const extNull = await ext.student.count({ where: tagWhere });
    cases.push({ name: "场景10 $extends 无上下文直通见全部 2（flag-off/cron 等价态）", expected: "2", actual: String(extNull), ok: extNull === 2 });

    // 场景11（核心未知）：$extends 内交互式事务 — hook 是否对 tx 内操作触发 + 嵌套是否报错
    //   决定阶段 2 的 89 处 $transaction(async tx=>) 必须手动 activateOrgScopeInTx
    mockCtx = { orgId: orgA.id, bypass: false };
    let txExtCount = -999;
    let txExtErr = "";
    let txExtThrew = false;
    try {
      txExtCount = await ext.$transaction(async (tx) => {
        return tx.student.count({ where: { name: { startsWith: TAG } } });
      });
    } catch (e) {
      txExtThrew = true;
      txExtErr = e instanceof Error ? e.message.slice(0, 80).replace(/\s+/g, " ") : "";
    }
    const txExtObserved =
      txExtThrew
        ? `事务内 hook 触发→嵌套报错（${txExtErr}）`
        : txExtCount === 1
          ? "事务内 hook 触发且隔离生效（count=1）"
          : txExtCount === 2
            ? "事务内 hook 未注入（count=2，需手动 activateOrgScopeInTx）"
            : `count=${txExtCount}`;
    // 断言预期行为：hook 在交互事务内触发、不报错、脱离连接执行带 set_config 的 count → 读到 1。
    // 若变成 threw / count=2，说明 Prisma 行为变化或机制前提崩，必须红以提示重审（不再伪绿）。
    cases.push({ name: `场景11 $extends 交互事务行为：${txExtObserved}`, expected: "不报错且 count=1", actual: txExtThrew ? `threw:${txExtErr}` : `count=${txExtCount}`, ok: !txExtThrew && txExtCount === 1 });

    // 场景12：交互事务内手动 activateOrgScope（阶段 2 真实做法）→ 隔离生效，且不嵌套报错
    mockCtx = null; // 关掉 extension 自动注入，纯走手动 set_config（模拟阶段 2 在 tx 内手动激活）
    let manualTxCount = -1;
    let manualTxThrew = false;
    let manualTxErr = "";
    try {
      manualTxCount = await ext.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ems_app`);
        await tx.$executeRawUnsafe(
          `SELECT set_config('app.enforce_rls','true',true), set_config('app.current_org_id',$1,true)`,
          orgA!.id,
        );
        return tx.student.count({ where: { name: { startsWith: TAG } } });
      });
    } catch (e) {
      manualTxThrew = true;
      manualTxErr = e instanceof Error ? e.message.slice(0, 80) : "";
    }
    cases.push({ name: `场景12 交互事务内手动 activateOrgScope 隔离生效 count=1 不报错（${manualTxThrew ? manualTxErr : "ok"}）`, expected: "1", actual: String(manualTxCount), ok: manualTxCount === 1 && !manualTxThrew });

    // 场景13（决定性证据）：实证 extension 自动注入在交互事务内「脱离外层事务连接」→ 破坏原子性
    //   ext.$transaction 内经 hook 自动注入做 create，外层故意 throw 触发 rollback；
    //   若该行仍存在 = hook 在独立连接已 commit（脱离外层事务）→ 证明阶段 2 的 89 处交互事务
    //   绝不能依赖 extension 自动注入，必须事务内直通 + 手动 activateOrgScopeInTx（场景12 路径）。
    // 不能吞错：必须校验「抛的是我们故意的 rollback」（证明 create 执行到了 throw），
    // 否则 create 因别的原因失败 → atomLeak=0 会伪装成「原子性安全」的错误结论。
    mockCtx = { orgId: orgA.id, bypass: false };
    const probeId = `${TAG}atom_${ts}`;
    const ROLLBACK_SENTINEL = "__M26_intentional_rollback__";
    let sawIntentional = false;
    let atomUnexpectedErr = "";
    try {
      await ext.$transaction(async (tx) => {
        await tx.student.create({ data: { id: probeId, name: `${TAG}ATOM`, organizationId: orgA!.id } });
        throw new Error(ROLLBACK_SENTINEL);
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes(ROLLBACK_SENTINEL)) sawIntentional = true;
      else atomUnexpectedErr = msg.slice(0, 100).replace(/\s+/g, " ");
    }
    const atomLeak = await raw.student.count({ where: { id: probeId } });
    // 决定性断言：① 看到故意的 rollback（create 已执行到 throw）② 行泄漏（leakRows=1 = 脱离外层事务）。
    // 任一不成立都红：sawIntentional=false → create 路径有真异常；leakRows=0 → 「脱离」前提不成立须重审。
    const atomConclusion = !sawIntentional
      ? `create 路径异常（${atomUnexpectedErr}）`
      : atomLeak === 1
        ? "脱离外层事务（行未回滚，leakRows=1）→ 阶段2 必须事务内直通+手动激活"
        : "意外：行已回滚（leakRows=0）→ extension 竟在外层事务内，机制前提需重审";
    cases.push({
      name: `场景13 [实证] extension 自动注入交互事务原子性：${atomConclusion}`,
      expected: "sawIntentional=true & leakRows=1（脱离已实证）",
      actual: `sawIntentional=${sawIntentional} leakRows=${atomLeak}`,
      ok: sawIntentional === true && atomLeak === 1,
    });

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
