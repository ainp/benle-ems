// M2.6 阶段 1 — RLS 请求级上下文管线 + 统一交互事务入口 + extension 工厂（只建不挂）
//
// 设计依据：tasks/plan_m26_rls.md §1 机制定型（含阶段 0 spike 修正）+ lessons #195。
//
// 三件套：
//   1. AsyncLocalStorage 存 { orgId, bypass, suppressAutoInject }
//      - withAuth / withMiniAuth 在请求入口 runWithRlsContext(...) 注入
//      - cron / 脚本用 runWithRlsBypass(...) 注入跨 org 上下文
//   2. runScopedTx(fn)：统一交互式事务入口
//      - 进入时把 ALS suppressAutoInject 置 true（让 extension hook 直通，避免「偷连接」破坏原子性）
//      - 事务内手动 activateOrgScopeInTx / activateRlsBypassInTx（与外层 tx 同连接，原子性保持）
//      - 阶段 2 把全仓 89 处 prisma.$transaction(async tx=>) 收敛到这里
//   3. withRlsInjection(base)：extension 工厂
//      - 对「非事务的顶层 query」用数组事务自动注入 set_config（Prisma 官方 RLS 扩展模式）
//      - hook 内的 raw 必须用 base 闭包（非 extend 后 client），否则 $executeRawUnsafe 再进 hook → 无限递归
//      - 检测 suppressAutoInject → 直通（交互事务由 runScopedTx 手动注入）
//      - 【硬依赖】只建不挂；全局挂载必须在阶段 2「89 处事务全部收敛到 runScopedTx」之后（阶段 2.5）
//
// Feature flag：ENABLE_RLS=false（默认）下：
//   - 上下文管线照常 run（零行为变化，因为 extension 未挂、runScopedTx 不注入，无消费者）
//   - runScopedTx 退化为普通 prisma.$transaction
//   - extension hook 直通
//   这保证阶段 2.5 挂 extension 时上下文已全链路就位。

import { AsyncLocalStorage } from "node:async_hooks";
import { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "./prisma";
import {
  rlsEnabled,
  activateOrgScopeInTx,
  activateRlsBypassInTx,
  type TxClient,
} from "./prisma-rls";

/** 失败关闭哨兵：受限上下文却拿不到 orgId 时，用绝不匹配的值让查询自然返回 0 行（对齐 org-scope.ts） */
const NO_ORG_SENTINEL = "__NO_ORG__";

export interface RlsContext {
  /** 受限用户的单一 organizationId；bypass=true 时为 null */
  orgId: string | null;
  /** true=跨 org 全量（super_admin / hq_* / cron / 脚本）；false=仅 orgId */
  bypass: boolean;
  /** true=当前处于交互事务内，extension hook 必须直通（由 runScopedTx 设置） */
  suppressAutoInject: boolean;
}

const storage = new AsyncLocalStorage<RlsContext>();

/** 读取当前 RLS 上下文（无则 undefined，表示裸跑/请求外） */
export function getRlsContext(): RlsContext | undefined {
  return storage.getStore();
}

/**
 * 测试钩子（M2.6 阶段 1）：在 ALS 上下文之外执行 fn，用于 dev-test 端点验证工厂的「无上下文直通」分支。
 * 生产代码不应调用（withAuth/withMiniAuth 已全包上下文，真正的无上下文仅 cron/脚本，阶段 3 处理）。
 */
export function __runOutsideRlsContextForTest<T>(fn: () => Promise<T>): Promise<T> {
  return storage.exit(fn);
}

/**
 * 请求级入口：把受限/全量上下文存入 ALS，handler 在其内执行。
 * withAuth / withMiniAuth 包装。flag-off 时同样 run（无消费者 → 零行为变化）。
 */
export function runWithRlsContext<T>(
  ctx: { orgId: string | null; bypass: boolean },
  fn: () => Promise<T>,
): Promise<T> {
  return storage.run(
    { orgId: ctx.orgId, bypass: ctx.bypass, suppressAutoInject: false },
    fn,
  );
}

/**
 * 跨 org 入口：cron / outbox-worker / admin 回填脚本用。设 bypass=true 上下文。
 * 阶段 3 接入；阶段 1 先提供。
 */
export function runWithRlsBypass<T>(fn: () => Promise<T>): Promise<T> {
  return storage.run(
    { orgId: null, bypass: true, suppressAutoInject: false },
    fn,
  );
}

/**
 * 统一交互式事务入口（阶段 2 全仓收敛目标）。
 *
 * 读 ALS 上下文决定 orgId/bypass：
 *   - ENABLE_RLS=false → 退化为普通 prisma.$transaction（零行为变化）
 *   - bypass → 事务内 activateRlsBypassInTx
 *   - 受限 → 事务内 activateOrgScopeInTx(tx, orgId)；orgId 缺失 fail-closed 用哨兵
 *
 * 关键：进入事务前把 suppressAutoInject 置 true，让本事务内任何 tx 操作触发的 extension hook 直通，
 * 不再「偷另一条连接开独立事务」破坏外层原子性（lessons #195 / spike 场景 13）。
 *
 * @param fn  业务闭包，接收 tx（必须用 tx.xx.xxx 而非 prisma.xx.xxx）
 */
export async function runScopedTx<T>(
  fn: (tx: TxClient) => Promise<T>,
  opts?: { maxWait?: number; timeout?: number; isolationLevel?: Prisma.TransactionIsolationLevel },
): Promise<T> {
  if (!rlsEnabled()) {
    return prisma.$transaction(
      (tx) => fn(tx as unknown as TxClient),
      opts,
    );
  }

  const cur = getRlsContext();
  // 无上下文却开了 scoped tx：请求外路径（cron/脚本）应显式 runWithRlsBypass 包裹。
  // fail-closed 抛错，避免静默降级成「看全部」（铁律 12）。
  if (!cur) {
    throw new Error(
      "[runScopedTx] 缺少 RLS 上下文：请求路径用 runWithRlsContext（withAuth/withMiniAuth 已包），" +
        "cron/脚本用 runWithRlsBypass 包裹后再调用",
    );
  }

  const scoped: RlsContext = { ...cur, suppressAutoInject: true };
  return storage.run(scoped, () =>
    prisma.$transaction(async (tx) => {
      if (scoped.bypass) {
        await activateRlsBypassInTx(tx);
      } else {
        await activateOrgScopeInTx(tx, scoped.orgId ?? NO_ORG_SENTINEL);
      }
      return fn(tx as unknown as TxClient);
    }, opts),
  );
}

/**
 * extension 工厂：给 base PrismaClient 叠加「非事务 query 自动注入 RLS set_config」。
 *
 * ⚠️ 只建不挂。全局挂载（prisma 单例）必须在阶段 2「89 处交互事务全部收敛到 runScopedTx」之后，
 * 否则裸 prisma.$transaction(async tx=>) 内的 tx 操作会触发本 hook「偷连接」破坏原子性（lessons #195）。
 *
 * @param base  未经 RLS 扩展的 client（可已套 withOrgDerivation）。
 *   hook 内的 raw 操作必须捕获 base 闭包 —— 若用 extend 后的 client，$executeRawUnsafe 会再进本 hook → 无限递归。
 */
export function withRlsInjection<T extends PrismaClient>(base: T): T {
  const extended = base.$extends({
    name: "rls-org-injection",
    query: {
      async $allOperations({
        args,
        query,
      }: {
        args: unknown;
        query: (a: unknown) => Promise<unknown>;
      }) {
        if (!rlsEnabled()) return query(args);
        const c = storage.getStore();
        if (!c) return query(args); // 无上下文：裸跑（policy fail-open 兜底；阶段 6 deny 前）
        if (c.suppressAutoInject) return query(args); // 交互事务内：runScopedTx 已手动注入

        // 数组事务：SET LOCAL ROLE + set_config + 真实 query 进同一 batch/连接，SET LOCAL 事务级生效
        const configOp = c.bypass
          ? base.$executeRawUnsafe(
              `SELECT set_config('app.enforce_rls','true',true), set_config('app.bypass_rls','true',true)`,
            )
          : base.$executeRawUnsafe(
              `SELECT set_config('app.enforce_rls','true',true), set_config('app.current_org_id',$1,true)`,
              c.orgId ?? NO_ORG_SENTINEL,
            );
        const r = await base.$transaction([
          base.$executeRawUnsafe(`SET LOCAL ROLE ems_app`),
          configOp,
          query(args) as unknown as Prisma.PrismaPromise<unknown>,
        ]);
        return r[r.length - 1];
      },
    },
  });
  // 运行时行为完全保留；类型层退回 base 接口（与 withOrgDerivation 同款 cast 理由）
  return extended as unknown as T;
}
