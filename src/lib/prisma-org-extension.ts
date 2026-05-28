// M1.1 Prisma Client Extension：12 张业务表写入时自动派生 organizationId
//
// 触发时机：create / createMany / upsert（仅 upsert 的 create 分支）
// 跳过条件：调用方已显式传 organizationId（包括 null —— 等于显式声明孤儿，由调用方负责）
//
// 派生规则（与 M0 backfill route 严格对齐）：
//   底座 Campus  ：HQ 兜底（创建校区无前驱表可推，默认归 HQ；加盟商分配场景显式传 orgId 覆盖）
//   A 类 7 表（有 campusId）：JOIN campuses → 取 organizationId；
//     campusId 缺失（Student 可空）则兜底 HQ
//   B 类 5 表（无/可空 campusId）：按硬规则推 + HQ 兜底
//     Payment   : order → deposit.campus → HQ
//     Refund    : campus → payment → HQ
//     Agreement : order → HQ
//     Attendance: schedule → HQ
//     Homework  : class → schedule → HQ
//
// Why 接 Extension 而非显式传：
//   1. 50+ service 文件 createXxx 调用面太广，零侵入加固 ORM 层是最稳的兜底
//   2. M1.2 加 NOT NULL 后，任何漏传 organizationId 的旧 service 调用都会被本 Extension 顶上
//   3. 显式传是未来可选优化（service 知道 orgId 时省一次 JOIN）
//
// Why HQ 兜底：业务边界外的孤儿（Refund 无 campus/payment、Payment 无 order/deposit）
// 数量极少（M0 prod 数据 0 行触发），兜底 HQ 比 NOT NULL 写入失败更可控。
//
// 性能：
//   - HQ.id 进程缓存 5min（变化频率 ~ 永不）
//   - campusId → orgId 进程缓存 60s（campus 增删极少；多副本部署也最多滞后 60s）
//   - order/payment/schedule/class 不缓存：实例数大，查一次的成本可接受

import { PrismaClient, Prisma } from "@prisma/client";

const HQ_CACHE_TTL_MS = 5 * 60_000;
const CAMPUS_CACHE_TTL_MS = 60_000;

let _hqOrgId: string | null = null;
let _hqOrgIdExpires = 0;
const campusOrgCache = new Map<string, { orgId: string | null; expires: number }>();

// 测试钩子：用例间隔离缓存（生产环境不会被调用）
export function __resetOrgDerivationCache() {
  _hqOrgId = null;
  _hqOrgIdExpires = 0;
  campusOrgCache.clear();
}

/**
 * 校区 organizationId 重派后必须立即作废该 campus 的缓存项，否则 60s 窗口内
 * 新创建的 lead/student/order 等仍按旧 orgId 落库（lessons #181 + M2.3 阶段 5）。
 *
 * 单实例进程内即时生效；多副本部署最多滞后 60s（与 cache TTL 一致，可接受）。
 */
export function invalidateCampusOrgCache(campusId: string): void {
  campusOrgCache.delete(campusId);
}

async function getHqOrgId(client: PrismaClient): Promise<string> {
  const now = Date.now();
  if (_hqOrgId && _hqOrgIdExpires > now) return _hqOrgId;
  const hq = await client.organization.findUnique({
    where: { code: "HQ" },
    select: { id: true },
  });
  if (!hq) {
    throw new Error(
      "[prisma-org-extension] HQ Organization 不存在；请先调用 POST /api/admin/backfill-organization-layer { dryRun:false } 初始化",
    );
  }
  _hqOrgId = hq.id;
  _hqOrgIdExpires = now + HQ_CACHE_TTL_MS;
  return hq.id;
}

async function getOrgIdByCampus(client: PrismaClient, campusId: string): Promise<string | null> {
  const now = Date.now();
  const cached = campusOrgCache.get(campusId);
  if (cached && cached.expires > now) return cached.orgId;
  const campus = await client.campus.findUnique({
    where: { id: campusId },
    select: { organizationId: true },
  });
  const orgId = campus?.organizationId ?? null;
  campusOrgCache.set(campusId, { orgId, expires: now + CAMPUS_CACHE_TTL_MS });
  return orgId;
}

// M2.6 阶段 7：派生 helper 查 RLS 表必须经 bypass tx（lessons #211）
// 切到 ems_app 后默认连接非 superuser，无上下文查 RLS 表 = deny 0 行 → 派生失败 → INSERT NULL → WITH CHECK 拦
// 用 array tx 同 batch 注入 SET LOCAL ROLE + set_config(bypass=true) + 真实 query，set_config(local=true) 对同 batch 后续语句生效
// 注意：client 是裸 PrismaClient（withOrgDerivation 套之前），不经过任何 hook，必须显式 bypass
// query 参数类型用 PrismaPromise（findUnique 等返回值）以满足 $transaction([]) 重载约束
async function pickOrgIdRow(
  client: PrismaClient,
  query: Prisma.PrismaPromise<{ organizationId: string | null } | null>,
): Promise<string | null> {
  const r = await client.$transaction([
    client.$executeRawUnsafe(`SET LOCAL ROLE ems_app`),
    client.$executeRawUnsafe(
      `SELECT set_config('app.enforce_rls','true',true), set_config('app.bypass_rls','true',true)`,
    ),
    query,
  ]);
  return (r[2] as { organizationId: string | null } | null)?.organizationId ?? null;
}

async function getOrgIdByOrder(client: PrismaClient, orderId: string): Promise<string | null> {
  return pickOrgIdRow(
    client,
    client.order.findUnique({ where: { id: orderId }, select: { organizationId: true } }),
  );
}

async function getOrgIdByDeposit(client: PrismaClient, depositId: string): Promise<string | null> {
  // Deposit 不在 12 张 RLS 表，campus 也不在 → 不需要 bypass tx
  const d = await client.deposit.findUnique({ where: { id: depositId }, select: { campusId: true } });
  if (!d?.campusId) return null;
  return getOrgIdByCampus(client, d.campusId);
}

async function getOrgIdByPayment(client: PrismaClient, paymentId: string): Promise<string | null> {
  return pickOrgIdRow(
    client,
    client.payment.findUnique({ where: { id: paymentId }, select: { organizationId: true } }),
  );
}

async function getOrgIdBySchedule(client: PrismaClient, scheduleId: string): Promise<string | null> {
  return pickOrgIdRow(
    client,
    client.schedule.findUnique({ where: { id: scheduleId }, select: { organizationId: true } }),
  );
}

async function getOrgIdByClass(client: PrismaClient, classId: string): Promise<string | null> {
  return pickOrgIdRow(
    client,
    client.class.findUnique({ where: { id: classId }, select: { organizationId: true } }),
  );
}

// ===== 事务内显式派生 helper（M1 fix Codex H1）=====
//
// ⚠️ 历史注释订正（M2.6 实证，lessons #199）：本段原写「Prisma Extension query hook 不拦截
//   tx.xxx 调用（事务客户端不继承 Extension）」—— 那是 Prisma < 4.16 的事实。本项目 Prisma 6.2：
//   $extends client 的 $transaction 回调 tx【携带 query 扩展】，故 prismaTxBase（= withOrgDerivation(base)，
//   见 prisma-base.ts）做的事务内 tx.xx.create 会触发本文件 create hook、自动派生注入 organizationId。
//   实证：dev-test-rls-phase1 端点 B8（脚本 verify-rls-phase1-dev.mjs，17/17）—— RLS 强开
//   （__setRlsEnabledForTest）下真实 runScopedTx(scope=orgA) 内 tx.class.create 不传 org →
//   经 campusId 派生注入 orgA → WITH CHECK 通过、落 org=orgA（与 B4 显式跨 org 写被拦成对）。
//   因此「事务内 create 落 NULL」的旧前提已不成立；runScopedTx 内对直列表（Class/Schedule/Attendance/
//   Homework/ClassHour 等 13 张 MODELS）的 create 无需手动补 org，hook 已覆盖。
//
// 本 helper 仍保留作【显式双保险 / fail-safe】：调用方在 tx.refund.create 前显式传 organizationId 时，
//   deriveOrgId 因 args.data 已含该 key 而跳过（hasOwnProperty 短路），两者不冲突。refund 主路径
//   （finance-refund/order-approval/finance-payment/period-transfer）沿用它，语义清晰且对 extension
//   行为变更免疫。永远返回 string —— 不命中 campus/payment/order 时强制 HQ 兜底。
//
// 性能：tx 内不能复用进程 cache（事务隔离），每次都查实表；refund 创建本身已是 5-10ms 级，
// 多 1-3 次 findUnique 影响可忽略；HQ 单例查询走主键索引同样毫秒级。
interface OrgDerivationTxClient {
  campus: { findUnique: (a: { where: { id: string }; select: { organizationId: true } }) => Promise<{ organizationId: string | null } | null> };
  payment: { findUnique: (a: { where: { id: string }; select: { organizationId: true } }) => Promise<{ organizationId: string | null } | null> };
  order: { findUnique: (a: { where: { id: string }; select: { organizationId: true } }) => Promise<{ organizationId: string | null } | null> };
  organization: { findUnique: (a: { where: { code: string }; select: { id: true } }) => Promise<{ id: string } | null> };
}

export async function resolveRefundOrgIdInTx(
  tx: OrgDerivationTxClient,
  refs: { campusId?: string | null; paymentId?: string | null; orderId?: string | null },
): Promise<string> {
  if (refs.campusId) {
    const c = await tx.campus.findUnique({ where: { id: refs.campusId }, select: { organizationId: true } });
    if (c?.organizationId) return c.organizationId;
  }
  if (refs.paymentId) {
    const p = await tx.payment.findUnique({ where: { id: refs.paymentId }, select: { organizationId: true } });
    if (p?.organizationId) return p.organizationId;
  }
  if (refs.orderId) {
    const o = await tx.order.findUnique({ where: { id: refs.orderId }, select: { organizationId: true } });
    if (o?.organizationId) return o.organizationId;
  }
  const hq = await tx.organization.findUnique({ where: { code: "HQ" }, select: { id: true } });
  if (!hq) {
    throw new Error(
      "[resolveRefundOrgIdInTx] HQ Organization 不存在；请先调用 POST /api/admin/backfill-organization-layer { dryRun:false } 初始化",
    );
  }
  return hq.id;
}

type ModelName =
  | "Campus"
  | "Lead" | "Visit" | "Student" | "Order" | "Class" | "Schedule" | "ClassHour"
  | "Payment" | "Refund" | "Agreement" | "Attendance" | "Homework";

// data 是 prisma create 的 args.data 单条对象。connect 形态会被 prisma 校验，extension 这里只看 scalar FK
interface CreateData {
  organizationId?: string | null;
  campusId?: string | null;
  orderId?: string | null;
  depositId?: string | null;
  paymentId?: string | null;
  scheduleId?: string | null;
  classId?: string | null;
}

/**
 * 核心派生函数：不返回 null（要么得到 orgId，要么 HQ 兜底）
 *
 * 若调用方已显式传 organizationId（包括 null），跳过派生让调用方自负；
 * 这是 backdoor —— 通常用于 backfill 脚本或测试。
 */
async function deriveOrgId(client: PrismaClient, model: ModelName, data: CreateData): Promise<string | undefined> {
  // 已显式声明（含 null = 故意写孤儿），不覆盖
  if (Object.prototype.hasOwnProperty.call(data, "organizationId")) {
    return undefined;
  }

  switch (model) {
    case "Campus": {
      // Campus 是底座 — 无前驱表，默认归 HQ；加盟商分配场景调用方应显式传 organizationId
      return await getHqOrgId(client);
    }
    case "Lead":
    case "Visit":
    case "Order":
    case "Class":
    case "Schedule":
    case "ClassHour":
    case "Student": {
      if (data.campusId) {
        const orgId = await getOrgIdByCampus(client, data.campusId);
        if (orgId) return orgId;
      }
      return await getHqOrgId(client);
    }
    case "Payment": {
      if (data.orderId) {
        const orgId = await getOrgIdByOrder(client, data.orderId);
        if (orgId) return orgId;
      }
      if (data.depositId) {
        const orgId = await getOrgIdByDeposit(client, data.depositId);
        if (orgId) return orgId;
      }
      return await getHqOrgId(client);
    }
    case "Refund": {
      if (data.campusId) {
        const orgId = await getOrgIdByCampus(client, data.campusId);
        if (orgId) return orgId;
      }
      if (data.paymentId) {
        const orgId = await getOrgIdByPayment(client, data.paymentId);
        if (orgId) return orgId;
      }
      return await getHqOrgId(client);
    }
    case "Agreement": {
      if (data.orderId) {
        const orgId = await getOrgIdByOrder(client, data.orderId);
        if (orgId) return orgId;
      }
      return await getHqOrgId(client);
    }
    case "Attendance": {
      if (data.scheduleId) {
        const orgId = await getOrgIdBySchedule(client, data.scheduleId);
        if (orgId) return orgId;
      }
      return await getHqOrgId(client);
    }
    case "Homework": {
      if (data.classId) {
        const orgId = await getOrgIdByClass(client, data.classId);
        if (orgId) return orgId;
      }
      if (data.scheduleId) {
        const orgId = await getOrgIdBySchedule(client, data.scheduleId);
        if (orgId) return orgId;
      }
      return await getHqOrgId(client);
    }
  }
}

// 模型名 → prisma client 上的属性名（首字母小写）
const MODELS: Array<{ pascal: ModelName; camel: string }> = [
  { pascal: "Campus", camel: "campus" },
  { pascal: "Lead", camel: "lead" },
  { pascal: "Visit", camel: "visit" },
  { pascal: "Student", camel: "student" },
  { pascal: "Order", camel: "order" },
  { pascal: "Class", camel: "class" },
  { pascal: "Schedule", camel: "schedule" },
  { pascal: "ClassHour", camel: "classHour" },
  { pascal: "Payment", camel: "payment" },
  { pascal: "Refund", camel: "refund" },
  { pascal: "Agreement", camel: "agreement" },
  { pascal: "Attendance", camel: "attendance" },
  { pascal: "Homework", camel: "homework" },
];

/**
 * 给 PrismaClient 套 organizationId 自动派生 Extension
 *
 * 用法：const prisma = withOrgDerivation(new PrismaClient())
 *
 * Why 用 client 而非 hook 内的 query：派生函数需要查 campus/order/payment 等只读表，
 * 这些表不在拦截列表内，用 unextended client 简单且不会递归。
 */
export function withOrgDerivation<T extends PrismaClient>(client: T) {
  const queryHooks = Object.fromEntries(
    MODELS.map(({ pascal, camel }) => [
      camel,
      {
        async create({ args, query }: { args: { data: CreateData }; query: (a: unknown) => Promise<unknown> }) {
          const orgId = await deriveOrgId(client, pascal, args.data);
          if (orgId !== undefined) {
            args.data = { ...args.data, organizationId: orgId };
          }
          return query(args);
        },
        async createMany({ args, query }: { args: { data: CreateData | CreateData[] }; query: (a: unknown) => Promise<unknown> }) {
          const isArray = Array.isArray(args.data);
          const list = isArray ? (args.data as CreateData[]) : [args.data as CreateData];
          const filled = await Promise.all(
            list.map(async (d) => {
              const orgId = await deriveOrgId(client, pascal, d);
              return orgId !== undefined ? { ...d, organizationId: orgId } : d;
            }),
          );
          args.data = isArray ? filled : filled[0];
          return query(args);
        },
        async upsert({ args, query }: { args: { create: CreateData; update: unknown; where: unknown }; query: (a: unknown) => Promise<unknown> }) {
          const orgId = await deriveOrgId(client, pascal, args.create);
          if (orgId !== undefined) {
            args.create = { ...args.create, organizationId: orgId };
          }
          return query(args);
        },
      },
    ]),
  );

  // Why cast as PrismaClient: $extends 返回 DynamicClientExtensionThis，与全仓 50+ 处接收
  // PrismaClient/TransactionClient 的辅助函数签名不兼容。运行时行为完全保留（hook 实际执行），
  // 仅在类型层退回到基础 PrismaClient 接口。
  // Why query: queryHooks as any：Object.fromEntries 推断为 index signature，
  // 而 $extends.query 期望 mapped type 关联到具体 model key —— 这里运行时 key 都正确，仅类型层无法表达
  return client.$extends({
    name: "auto-derive-organization-id",
    query: queryHooks as never,
  }) as unknown as T;
}
