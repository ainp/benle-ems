// M2.6 阶段 1 — RLS 请求级上下文管线 + 统一交互事务入口 + extension 工厂（只建不挂）
//
// 设计依据：tasks/plan_m26_rls.md §1 机制定型（含阶段 0 spike 修正）+ lessons #195/#196。
//
// 三件套：
//   1. AsyncLocalStorage 存 { orgId, bypass }
//      - withAuth / withMiniAuth 在请求入口 runWithRlsContext(...) 注入
//      - cron / 脚本用 runWithRlsBypass(...) 注入跨 org 上下文
//   2. runScopedTx(fn)：统一交互式事务入口
//      - 走 prismaTxBase（prisma-base.ts，仅派生、【无】RLS hook/守卫）的 $transaction → 不偷连接
//      - 事务内手动 activateOrgScopeInTx / activateRlsBypassInTx（与外层 tx 同连接，原子性保持）
//      - 进入时置 ALS inScopedTx=true → 守卫拦截误用的全局 prisma.xx
//      - 阶段 2 把全仓 89 处 prisma.$transaction(async tx=>) 收敛到这里
//   3. withScopedTxGuard(base)：事务内全局 prisma 守卫工厂（阶段 1 挂到查询单例 prisma）
//      - 仅「抛错或直通」，绝不开数组事务 → 对裸 $transaction 零副作用，可安全提前挂
//   4. withRlsInjection(base)：守卫 + 非事务 query 自动注入 set_config（Prisma 官方 RLS 扩展模式）
//      - hook 内的 raw 必须用 base 闭包（非 extend 后 client），否则 $executeRawUnsafe 再进 hook → 无限递归
//      - 【硬依赖】只建不挂；阶段 2.5 才把 prisma 改为 withRlsInjection(prismaTxBase)（取代 withScopedTxGuard）
//
// ── Codex review 第 10/11 轮：双客户端 + 事务内守卫，从机制上消灭旁路与原子性逃逸 ────
//   第 10 轮：旧设计靠 ALS suppressAutoInject 让 hook 在事务内直通，但 hook 无法区分「tx 操作」与
//     「事务内误用的全局 prisma.xx」，后者另取连接、不带 SET ROLE → superuser 静默全量旁路。
//   第 11 轮：即便把上述误用 scope 住，它仍在另一条连接 → 外层 rollback 不回滚（原子性逃逸，#195 场景 13）。
//   定型：① 交互事务走 prismaTxBase（无 hook）→ tx.xx 干净、原子性靠 activate* 同连接保持；
//         ② 查询单例 prisma 挂守卫 → runScopedTx 内（inScopedTx）误用全局 prisma.xx 直接抛错（fail-loud），
//            既不旁路也不逃逸；③ 删除 suppressAutoInject（人为可遗漏开关 → 结构性旁路）。详见 prisma.ts。
//
// Feature flag：ENABLE_RLS=false（默认）下：
//   - 上下文管线照常 run（零行为变化，因为 extension 未挂、runScopedTx 不注入，无消费者）
//   - runScopedTx 退化为普通 prismaTxBase.$transaction
//   - extension hook 直通
//   这保证阶段 2.5 挂 extension 时上下文已全链路就位。

// 注意：用裸 "async_hooks" 而非 "node:async_hooks"。本模块经 prisma.ts 被 instrumentation 的
// edge 编译链（middleware 存在 → instrumentation 也做 edge build）拉入，edge webpack 不处理
// "node:" scheme（UnhandledSchemeError）；裸 async_hooks 走 Next edge 的 AsyncLocalStorage polyfill。
// RLS 仅在 nodejs runtime 真正运行，edge 下不消费 ALS，仅需构建期可解析。
import { AsyncLocalStorage } from "async_hooks";
import { Prisma, PrismaClient } from "@prisma/client";
import { prismaTxBase } from "./prisma-base";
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
  /**
   * true=当前正处于 runScopedTx 的交互事务内（由 runScopedTx 自动置位）。
   * 查询单例 prisma 的守卫 hook 据此拦截「事务内误用全局 prisma.xx」——抛错而非静默逃逸/旁路。
   * 业务代码【绝不】手动设置。
   */
  inScopedTx?: boolean;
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
 * 关键：走 prismaTxBase（无 RLS hook、无守卫的基座）的 $transaction，hook 不会在事务路径触发，
 * 因此不存在「偷另一条连接开独立事务」破坏外层原子性的问题（lessons #195 / spike 场景 13）；
 * SET LOCAL ROLE + set_config 由 activate* 在外层 tx 同连接内手动执行，隔离与原子性双保。
 *
 * 进入事务时把 ALS inScopedTx 置 true：此时若 fn 内误用全局 prisma.xx（守卫单例），
 * 守卫 hook 立即抛错，杜绝「另取连接 → 逃逸外层事务（原子性）+ 绕过隔离（旁路）」。
 *
 * @param fn  业务闭包，接收 tx（必须用 tx.xx.xxx 而非 prisma.xx.xxx）
 */
export async function runScopedTx<T>(
  fn: (tx: TxClient) => Promise<T>,
  opts?: { maxWait?: number; timeout?: number; isolationLevel?: Prisma.TransactionIsolationLevel },
): Promise<T> {
  const cur = getRlsContext();

  if (!rlsEnabled()) {
    // flag-off：退化普通事务，但仍设 inScopedTx → 守卫始终在线，runScopedTx 严格安全于裸 $transaction。
    const offCtx: RlsContext = {
      orgId: cur?.orgId ?? null,
      bypass: cur?.bypass ?? true,
      inScopedTx: true,
    };
    return storage.run(offCtx, () =>
      prismaTxBase.$transaction((tx) => fn(tx as unknown as TxClient), opts),
    );
  }

  // 无上下文却开了 scoped tx：请求外路径（cron/脚本）应显式 runWithRlsBypass 包裹。
  // fail-closed 抛错，避免静默降级成「看全部」（铁律 12）。
  if (!cur) {
    throw new Error(
      "[runScopedTx] 缺少 RLS 上下文：请求路径用 runWithRlsContext（withAuth/withMiniAuth 已包），" +
        "cron/脚本用 runWithRlsBypass 包裹后再调用",
    );
  }

  // prismaTxBase 无 RLS hook/守卫 → 事务内 tx 操作干净；inScopedTx=true 让守卫拦截误用的全局 prisma.xx。
  return storage.run({ ...cur, inScopedTx: true }, () =>
    prismaTxBase.$transaction(async (tx) => {
      if (cur.bypass) {
        await activateRlsBypassInTx(tx);
      } else {
        await activateOrgScopeInTx(tx, cur.orgId ?? NO_ORG_SENTINEL);
      }
      return fn(tx as unknown as TxClient);
    }, opts),
  );
}

/**
 * 事务内全局 prisma 守卫：runScopedTx 内（inScopedTx=true）任何经守卫单例的全局 prisma.xx 操作，
 * 都意味着「本该用 tx.xx 却误用了全局单例」——它会另取连接，既逃逸外层事务（破坏原子性）
 * 又绕过本事务的 org 隔离。直接抛错（fail-loud），逼迫改用注入的 tx 客户端。
 *
 * 与 rlsEnabled 无关：原子性逃逸不依赖 RLS 是否开启，守卫始终在线。
 */
function assertNoStrayQueryInScopedTx(): void {
  if (storage.getStore()?.inScopedTx) {
    throw new Error(
      "[runScopedTx] 检测到事务内使用全局 prisma.xx：会另取连接、逃逸外层事务（破坏原子性）" +
        "并绕过本事务的 org 隔离。请改用注入的 tx 客户端（tx.xx）。",
    );
  }
}

/**
 * 守卫工厂（阶段 1 挂到查询单例 prisma）：只加「事务内禁用全局 prisma」守卫，不做 RLS 注入。
 *
 * 为何阶段 1 单独挂守卫而非直接挂 withRlsInjection：withRlsInjection 在 flag-on 时会对非事务 query
 * 开数组事务，而阶段 1「89 处交互事务尚未收敛」，若直接挂会让裸 prisma.$transaction 被偷连接破坏原子性
 * （lessons #195）。守卫 hook 只抛错或直通、绝不开数组事务 → 对裸 $transaction 零副作用，可安全提前挂。
 *
 * 守卫只对「事务内」（inScopedTx）触发；正常请求路径 inScopedTx=false → 直通，零影响。
 */
export function withScopedTxGuard<T extends PrismaClient>(base: T): T {
  const extended = base.$extends({
    name: "scoped-tx-stray-guard",
    query: {
      async $allOperations({
        args,
        query,
      }: {
        args: unknown;
        query: (a: unknown) => Promise<unknown>;
      }) {
        assertNoStrayQueryInScopedTx();
        return query(args);
      },
    },
  });
  return extended as unknown as T;
}

/**
 * 13 张 RLS policy 表的 Prisma model 名（与 enable_rls / rls_merchant_accounts migration 一致）。
 * 无上下文裸跑时仅对这些表告警——非 RLS 表无 policy、裸跑不泄露。
 */
const RLS_TABLE_MODELS = new Set<string>([
  "Lead", "Visit", "Student", "Order", "Agreement", "Payment",
  "Refund", "Class", "Schedule", "ClassHour", "Attendance", "Homework",
  "MerchantAccount", // P1 支付多商户化（收款账户隔离）
  "InterEntitySettlement", // P2-B 跨实体清分台账（同 org 代收往来款隔离）
]);

/** [rls-shadow][no-context] 节流：同 model:operation 5 分钟最多告警一次，避免热路径刷屏 */
const _noCtxLastWarn = new Map<string, number>();
const NO_CTX_THROTTLE_MS = 5 * 60 * 1000;

/** 测试用：清空 no-context 节流表（dev-test 端点重复断言前调） */
export function __clearNoCtxThrottleForTest(): void {
  _noCtxLastWarn.clear();
}

/**
 * 尽力从 raw op 的 args 提取 SQL 文本前缀，供 no-context 告警人工判断查的哪张表（提取不出返回 "?"）。
 * 覆盖 $queryRaw 模板（TemplateStringsArray）/ $queryRawUnsafe(sql,...) / Prisma.Sql 等多种形态；
 * 解析失败不影响告警（raw 一律告警），仅丢失 hint。
 */
function rawSqlHint(args: unknown): string {
  try {
    if (typeof args === "string") return args.slice(0, 80);
    if (Array.isArray(args)) {
      const first = args[0];
      if (typeof first === "string") return first.slice(0, 80); // $queryRawUnsafe(sql, ...)
      if (Array.isArray(first)) return (first as string[]).join("?").slice(0, 80); // tagged template strings
    }
    if (args && typeof args === "object") {
      const a = args as Record<string, unknown>;
      if (typeof a.query === "string") return a.query.slice(0, 80);
      if (typeof a.sql === "string") return a.sql.slice(0, 80);
      if (Array.isArray(a.strings)) return (a.strings as string[]).join("?").slice(0, 80); // Prisma.Sql
    }
  } catch {
    /* 提取失败：返回 "?"，不影响告警 */
  }
  return "?";
}

/**
 * 通道 C：无 ALS 上下文的 prisma 调用——**绕过 withAuth/withMiniAuth 的请求路径**
 * （微信支付/消息回调、webhook、遗漏包装的 route）。阶段 6 deny-by-default 已生效，
 * 这类路径 DB policy 强制返回 0 行——埋点 A（ctx-missing）只覆盖「经过 withAuth 但无 org」，
 * 探测不到这类完全无上下文的路径，cron 巡检也看不到瞬时请求态，故需此通道在 hook 中心点捕获并告警。
 *
 * 覆盖判据（Codex stop-time review v2 修正 raw 漏报）：
 *   - model op：仅 13 张 RLS 表 model 告警；非 RLS 表无 policy、裸跑不泄露 → 跳过。
 *   - raw op（model=undefined）：**一律告警**。无法从 model 判表，且无上下文 raw 本就罕见
 *     （阶段 4 审计确认现有 raw 站点全在上下文内），任何新的无上下文 raw 都可能查 RLS 表 →
 *     宁可多报不漏报。原「排除 raw 避免 health SELECT 1 噪音」前提不成立——/api/health 纯
 *     `{status:ok}` 不查 DB。附 rawSqlHint(args) SQL 片段供人工判表。
 * 节流防噪音。返回是否实际告警（供测试断言）。
 */
export function reportNoContextQuery(model: string | undefined, operation: string, args?: unknown): boolean {
  let label: string;
  if (model === undefined) {
    label = "$raw"; // raw 一律告警（无法从 model 判表，宁可多报不漏报）
  } else {
    if (!RLS_TABLE_MODELS.has(model)) return false; // 非 RLS 表 model：无 policy、裸跑不泄露
    label = model;
  }
  const key = `${label}:${operation}`;
  const now = Date.now();
  if (now - (_noCtxLastWarn.get(key) ?? 0) < NO_CTX_THROTTLE_MS) return false;
  _noCtxLastWarn.set(key, now);
  const hint = model === undefined ? ` sql="${rawSqlHint(args)}"` : "";
  console.warn(
    `[rls-shadow][no-context] model=${label} op=${operation}${hint} —— 无 ALS 上下文裸跑；` +
      `阶段 6 deny-by-default 已生效，该路径 DB policy 强制返回 0 行，必须在入口包 runWithRlsContext（业务）或 runWithRlsBypass（系统/回调）`,
  );
  return true;
}

/**
 * extension 工厂：给 base PrismaClient 叠加「事务内全局 prisma 守卫 + 非事务 query 自动注入 RLS set_config」。
 *
 * ⚠️ 只建不挂。阶段 2.5 才把 prisma 改为 withRlsInjection(prismaTxBase)（取代阶段 1 的 withScopedTxGuard）。挂载后：
 *   - 非事务 query 经本 hook 数组事务注入 → 隔离
 *   - 交互事务走 prismaTxBase（无此 hook）→ 不偷连接、原子性保持（runScopedTx）
 *   - runScopedTx 内误用全局 prisma.xx → 守卫（首行 assertNoStrayQueryInScopedTx）抛错，
 *     杜绝原子性逃逸 + 旁路（绝不走到下方数组事务）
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
        model,
        operation,
      }: {
        args: unknown;
        query: (a: unknown) => Promise<unknown>;
        model?: string;
        operation: string;
      }) {
        assertNoStrayQueryInScopedTx(); // 事务内误用全局 prisma.xx → 抛错（杜绝逃逸+旁路），先于一切
        if (!rlsEnabled()) return query(args);
        const c = storage.getStore();
        if (!c) {
          // 通道 C：无 ALS 上下文的 prisma 调用（绕过 withAuth/withMiniAuth 的回调/webhook/遗漏包装）。
          // 阶段 6 已 deny-by-default：DB policy 对无上下文连接强制 0 行（②org 匹配 + ③bypass 段全 false），
          //   这是 DB 层硬隔离兜底。此处保留 console.warn 告警【新增的】裸路径便于排查，
          //   应用层【不抛错、不改行为】（A1 决策：DB deny 已兜底，raw op 无法判表、抛错会误伤）。
          // 传 args 供 raw op 提取 SQL hint。
          reportNoContextQuery(model, operation, args);
          return query(args); // DB policy 已 deny 兜底；应用层仅告警，不改行为
        }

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
