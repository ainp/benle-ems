import { z } from "zod";

/**
 * FranchiseSettlement API 入参白名单（M3.1）
 *
 * .strict() 拒绝未知字段（参 lessons #185）
 *
 * 状态机：
 *   1=已生成待确认 → 2=加盟商已确认 → 3=已付款 → 5=已核销
 *                          ↓ (任一方)        ↓
 *                          4=争议中 ←─────────┘
 *   说明：
 *     - 0 是占位（"待生成"），生成后直接进 1，不会落库为 0
 *     - 争议中可以回到 1（修订后重发待确认）
 */

const PERIOD_MONTH = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "periodMonth 格式必须为 YYYY-MM");

export const generateSettlementSchema = z
  .object({
    organizationId: z.string().min(1, "缺少 organizationId"),
    periodMonth: PERIOD_MONTH,
    /** 重新生成时覆盖现有记录（仅 status=1 待确认时允许） */
    force: z.boolean().optional().default(false),
  })
  .strict();

export const listSettlementsSchema = z
  .object({
    organizationId: z.string().min(1).optional(),
    periodMonth: PERIOD_MONTH.optional(),
    status: z.coerce.number().int().min(0).max(5).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(20),
  })
  .strict();

export const markPaidSchema = z
  .object({
    id: z.string().min(1),
    invoiceNo: z.string().trim().max(100).optional(),
    invoiceUrl: z.string().trim().max(500).optional(),
    remark: z.string().trim().max(2000).optional(),
  })
  .strict();

export const markDisputeSchema = z
  .object({
    id: z.string().min(1),
    remark: z.string().trim().min(10, "争议说明至少 10 字").max(2000),
  })
  .strict();

export const simpleActionSchema = z
  .object({ id: z.string().min(1) })
  .strict();

export type GenerateSettlementInput = z.infer<typeof generateSettlementSchema>;
export type ListSettlementsInput = z.infer<typeof listSettlementsSchema>;
export type MarkPaidInput = z.infer<typeof markPaidSchema>;
export type MarkDisputeInput = z.infer<typeof markDisputeSchema>;

/**
 * cron handler payload 共享 schema（franchise-monthly-settlement / franchise-revenue-anomaly 共用）
 *
 * .strict() + 严格类型：杜绝拼写错误退化为危险默认值。
 *   ❌ 反例（旧版静默退化）：
 *     - dryRun: "true"（字符串）→ `=== true` 比较为 false → 真发通知/写库
 *     - organizationIds: "abc"（非数组）→ Array.isArray=false → null → 全量扫描
 *     - 未知字段拼写错误（dryrun/orgIds/period_month）→ 静默被吞 → 走默认行为
 *   ✅ 现在：上述任一非法值都会让 cron job 直接抛错进 failed 队列。
 *
 * Codex stop-time review v8 新增：confirmFullRun 显式逃生通道（仅手动触发场景生效）。
 *   手动触发（job.name 以 :manual 结尾）+ 空 payload → handler 静默走全量真跑（默认 periodMonth=上月、全量扫描、真发通知）。
 *   现在 handler 在手动触发场景强制三选一：dryRun=true / organizationIds 非空 / confirmFullRun=true。
 *   自动 cron 触发（无 :manual 后缀）走默认值不受影响。
 */
export const franchiseCronPayloadSchema = z
  .object({
    periodMonth: PERIOD_MONTH.optional(),
    dryRun: z.boolean().optional(),
    organizationIds: z.array(z.string().min(1, "organizationIds 元素不能为空字符串")).optional(),
    /** 手动触发场景显式承担「全量真跑」责任（cron 自动触发可忽略此字段） */
    confirmFullRun: z.boolean().optional(),
  })
  .strict();

export type FranchiseCronPayload = z.infer<typeof franchiseCronPayloadSchema>;

/**
 * 加盟运营看板入参（HQ 视角，默认近 12 月）
 * - from/to 都是 YYYY-MM，闭区间
 * - 缺省时由 service 端推近 12 月窗口
 */
export const franchiseDashboardQuerySchema = z
  .object({
    from: PERIOD_MONTH.optional(),
    to: PERIOD_MONTH.optional(),
  })
  .strict()
  .refine(
    (v) => !v.from || !v.to || v.from <= v.to,
    { message: "from 必须早于或等于 to", path: ["from"] },
  );

export type FranchiseDashboardQueryInput = z.infer<typeof franchiseDashboardQuerySchema>;

/** UTC 月边界 helper（periodMonth 'YYYY-MM' → [start, end)） */
export function periodMonthRange(periodMonth: string): { start: Date; end: Date; year: number; month: number } {
  const [y, m] = periodMonth.split("-").map(Number);
  return {
    start: new Date(Date.UTC(y, m - 1, 1, 0, 0, 0, 0)),
    end: new Date(Date.UTC(y, m, 1, 0, 0, 0, 0)),
    year: y,
    month: m,
  };
}

/**
 * 推近 N 个自然月窗口（含当月），返回 [from, to] 形态的 YYYY-MM 字符串
 * - 以 Asia/Shanghai 视角推月（与 cron previousMonth 共用语义）
 * - N=12 即默认看板窗口
 */
export function recentMonthsWindow(n: number, now: Date = new Date()): { from: string; to: string } {
  if (n < 1) throw new Error("recentMonthsWindow: n 必须 ≥ 1");
  const sh = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Shanghai" }));
  const year = sh.getFullYear();
  const monthIdx0 = sh.getMonth();
  const to = `${year}-${String(monthIdx0 + 1).padStart(2, "0")}`;
  const fromDate = new Date(year, monthIdx0 - (n - 1), 1);
  const fromY = fromDate.getFullYear();
  const fromM = fromDate.getMonth() + 1;
  const from = `${fromY}-${String(fromM).padStart(2, "0")}`;
  return { from, to };
}

/** 枚举从 from 到 to 的全部 YYYY-MM（含两端，必须 from<=to） */
export function enumerateMonths(from: string, to: string): string[] {
  if (from > to) return [];
  const [fy, fm] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  const out: string[] = [];
  let y = fy;
  let m = fm;
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}
