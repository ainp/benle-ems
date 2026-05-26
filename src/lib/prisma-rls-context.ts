// M2.6 阶段 1 — RLS 请求级上下文管线 + 统一交互事务入口 + extension 工厂（只建不挂）
//
// 设计依据：tasks/plan_m26_rls.md §1 机制定型（含阶段 0 spike 修正）+ lessons #195/#196。
//
// 三件套：
//   1. AsyncLocalStorage 存 { orgId, bypass }
//      - withAuth / withMiniAuth 在请求入口 runWithRlsContext(...) 注入
//      - cron / 脚本用 runWithRlsBypass(...) 注入跨 org 上下文
//   2. runScopedTx(fn)：统一交互式事务入口
//      - 走 prismaTxBase（仅派生、【永不】挂 RLS hook）的 $transaction → hook 不触发 → 不偷连接
//      - 事务内手动 activateOrgScopeInTx / activateRlsBypassInTx（与外层 tx 同连接，原子性保持）
//      - 阶段 2 把全仓 89 处 prisma.$transaction(async tx=>) 收敛到这里
//   3. withRlsInjection(base)：extension 工厂
//      - 对「非事务的顶层 query」用数组事务自动注入 set_config（Prisma 官方 RLS 扩展模式）
//      - hook 内的 raw 必须用 base 闭包（非 extend 后 client），否则 $executeRawUnsafe 再进 hook → 无限递归
//      - 【硬依赖】只建不挂；阶段 2.5 才把 prisma 改为 withRlsInjection(prismaTxBase)
//
// ── suppressAutoInject 已删除（Codex review 第 10 轮：消灭可预期旁路）──────────────
//   旧设计靠 ALS suppressAutoInject 让 hook 在交互事务内直通，但 hook 无法区分「tx 操作」与
//   「事务内被误用的全局 prisma.xx」，后者会另取连接、不带 SET ROLE → superuser 静默全量旁路。
//   新设计：交互事务一律走 prismaTxBase（无 hook 客户端），hook 根本不会在事务路径触发；
//   而 runScopedTx 内若误用全局 prisma.xx，hook 照常注入 → 被 org scope 住（不再降级 superuser）。
//   旁路从机制上消失，无需 suppressAutoInject 这一「人为可遗漏」的开关。详见 prisma.ts 注释。
//
// Feature flag：ENABLE_RLS=false（默认）下：
//   - 上下文管线照常 run（零行为变化，因为 extension 未挂、runScopedTx 不注入，无消费者）
//   - runScopedTx 退化为普通 prismaTxBase.$transaction
//   - extension hook 直通
//   这保证阶段 2.5 挂 extension 时上下文已全链路就位。

import { AsyncLocalStorage } from "node:async_hooks";
import { Prisma, PrismaClient } from "@prisma/client";
import { prismaTxBase } from "./prisma";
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
  return storage.run({ orgId: ctx.orgId, bypass: ctx.bypass }, fn);
}

/**
 * 跨 org 入口：cron / outbox-worker / admin 回填脚本用。设 bypass=true 上下文。
 * 阶段 3 接入；阶段 1 先提供。
 */
export function runWithRlsBypass<T>(fn: () => Promise<T>): Promise<T> {
  return storage.run({ orgId: null, bypass: true }, fn);
}

/**
 * 统一交互式事务入口（阶段 2 全仓收敛目标）。
 *
 * 读 ALS 上下文决定 orgId/bypass：
 *   - ENABLE_RLS=false → 退化为普通 prismaTxBase.$transaction（零行为变化）
 *   - bypass → 事务内 activateRlsBypassInTx
 *   - 受限 → 事务内 activateOrgScopeInTx(tx, orgId)；orgId 缺失 fail-closed 用哨兵
 *
 * 关键：走 prismaTxBase（无 RLS hook 的客户端）的 $transaction，hook 根本不会在事务路径触发，
 * 因此不存在「偷另一条连接开独立事务」破坏外层原子性的问题（lessons #195 / spike 场景 13）；
 * SET LOCAL ROLE + set_config 由 activate* 在外层 tx 同连接内手动执行，隔离与原子性双保。
 *
 * @param fn  业务闭包，接收 tx（必须用 tx.xx.xxx 而非 prisma.xx.xxx）
 */
export async function runScopedTx<T>(
  fn: (tx: TxClient) => Promise<T>,
  opts?: { maxWait?: number; timeout?: number; isolationLevel?: Prisma.TransactionIsolationLevel },
): Promise<T> {
  if (!rlsEnabled()) {
    return prismaTxBase.$transaction((tx) => fn(tx as unknown as TxClient), opts);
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

  // 上下文已由 runWithRlsContext/runWithRlsBypass 激活，无需再 storage.run。
  // prismaTxBase 无 RLS hook → 事务内 tx 操作不触发自动注入，由下方 activate* 手动隔离。
  return prismaTxBase.$transaction(async (tx) => {
    if (cur.bypass) {
      await activateRlsBypassInTx(tx);
    } else {
      await activateOrgScopeInTx(tx, cur.orgId ?? NO_ORG_SENTINEL);
    }
    return fn(tx as unknown as TxClient);
  }, opts);
}

/**
 * extension 工厂：给 base PrismaClient 叠加「非事务 query 自动注入 RLS set_config」。
 *
 * ⚠️ 只建不挂。阶段 2.5 才把 prisma 改为 withRlsInjection(prismaTxBase)。挂载后：
 *   - 非事务 query 经本 hook 数组事务注入 → 隔离
 *   - 交互事务走 prismaTxBase（无此 hook）→ 不偷连接、原子性保持（runScopedTx）
 *   - 即便 runScopedTx 内误用全局 prisma.xx，本 hook 照常注入 → 被 scope 住（不降级 superuser）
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
