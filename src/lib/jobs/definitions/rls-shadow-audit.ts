// M2.6 阶段 5 — prod 影子模式 DB 侧主动巡检
//
// 背景：阶段 5 在 prod 打开 ENABLE_RLS=true，让 withRlsInjection 注入路径真实承载流量。
//   带 ALS 上下文的请求开闸即按 org 真过滤；fail-open 仅兜底「未注入上下文的连接」（阶段 6 才去掉）。
//
// 本 cron 每 6 小时用 prismaTxBase（无 hook 基座）做四项 DB 侧巡检，任一异常即推 super_admin 站内消息。
//   与 with-auth/mini-auth 的请求侧被动埋点（[rls-shadow][ctx-missing] 日志）构成「日志 + cron」双通道。
//
// 连接策略：worker.ts 用 runWithRlsBypass() 包裹 handler，但端到端冒烟需自己控 set_config，
//   故全程用 prismaTxBase（绕过 hook），在裸事务里手动 SET LOCAL ROLE + set_config 模拟注入。
//
// 出口判据通道 B：连续 14 天 0 异常（无 rls_shadow_alert Notification 产生）。

import { prismaTxBase } from "@/lib/prisma";

/** 12 张接 RLS policy 的多租户业务表（campuses/course_skus 不接 RLS，见 enable_rls migration 注释） */
const RLS_TABLES = [
  "leads", "visits", "students", "orders", "agreements", "payments",
  "refunds", "classes", "schedules", "class_hours", "attendances", "homeworks",
] as const;

export interface Failure {
  check: string;
  detail: string;
}

/** ① policy/role 健康自检：12 表 policy 都在 + ENABLE+FORCE + ems_app 非 super 非 bypassrls */
async function checkPolicyAndRole(failures: Failure[]): Promise<void> {
  const policyCnt = await prismaTxBase.$queryRaw<Array<{ cnt: bigint }>>`
    SELECT count(*)::bigint AS cnt FROM pg_policies
    WHERE policyname = 'org_isolation' AND tablename = ANY(${[...RLS_TABLES]})`;
  const pc = Number(policyCnt[0]?.cnt ?? 0);
  if (pc !== RLS_TABLES.length) {
    failures.push({ check: "policy 数", detail: `org_isolation policy 命中 ${pc}/${RLS_TABLES.length}（migration 漂移会让 RLS 静默失效）` });
  }

  const rlsOn = await prismaTxBase.$queryRaw<Array<{ cnt: bigint }>>`
    SELECT count(*)::bigint AS cnt FROM pg_class
    WHERE relname = ANY(${[...RLS_TABLES]}) AND relrowsecurity AND relforcerowsecurity`;
  const ro = Number(rlsOn[0]?.cnt ?? 0);
  if (ro !== RLS_TABLES.length) {
    failures.push({ check: "ENABLE+FORCE", detail: `ENABLE+FORCE 命中 ${ro}/${RLS_TABLES.length}（缺 FORCE 时 db owner 绕过 policy）` });
  }

  const role = await prismaTxBase.$queryRaw<Array<{ rolsuper: boolean; rolbypassrls: boolean }>>`
    SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'ems_app'`;
  if (role.length === 0) {
    failures.push({ check: "ems_app role", detail: "ems_app 角色不存在（hook 的 SET LOCAL ROLE 会失败）" });
  } else if (role[0].rolsuper || role[0].rolbypassrls) {
    failures.push({ check: "ems_app role", detail: `ems_app 拥有 rolsuper=${role[0].rolsuper}/rolbypassrls=${role[0].rolbypassrls}（会无条件绕过 RLS）` });
  }
}

/** ② 注入链路端到端冒烟：设 org → 只见该 org；设不存在 org → 0；设 bypass → 全量。三段断言 */
async function checkInjectionSmoke(failures: Failure[]): Promise<void> {
  // 用裸查（fail-open）拿一个数据最多的真实 org 作基准 + 该 org 的 students count
  const top = await prismaTxBase.$queryRaw<Array<{ orgId: string; cnt: bigint }>>`
    SELECT "organizationId" AS "orgId", count(*)::bigint AS cnt
    FROM students WHERE "organizationId" IS NOT NULL
    GROUP BY "organizationId" ORDER BY count(*) DESC LIMIT 1`;
  if (top.length === 0) {
    // 无任何带 org 的 students：跳过冒烟（无基准），不算异常
    console.log("[rls-shadow-audit] 冒烟②跳过：无带 organizationId 的 students 基准");
    return;
  }
  const orgId = top[0].orgId;
  const expectScoped = Number(top[0].cnt);

  const total = await prismaTxBase.$queryRaw<Array<{ cnt: bigint }>>`
    SELECT count(*)::bigint AS cnt FROM students`;
  const expectTotal = Number(total[0]?.cnt ?? 0);

  // 在裸事务里手动注入（prismaTxBase 无 hook，不会偷连接），SET LOCAL 事务级生效
  const probe = async (cfgSql: string, arg?: string): Promise<number> =>
    prismaTxBase.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE ems_app`);
      if (arg !== undefined) await tx.$executeRawUnsafe(cfgSql, arg);
      else await tx.$executeRawUnsafe(cfgSql);
      const r = await tx.$queryRaw<Array<{ cnt: bigint }>>`SELECT count(*)::bigint AS cnt FROM students`;
      return Number(r[0]?.cnt ?? -1);
    });

  const scoped = await probe(`SELECT set_config('app.enforce_rls','true',true), set_config('app.current_org_id',$1,true)`, orgId);
  if (scoped !== expectScoped) {
    failures.push({ check: "冒烟-scoped", detail: `enforce+org=${orgId} 见 ${scoped}，期望 ${expectScoped}（注入过滤异常）` });
  }

  const none = await probe(`SELECT set_config('app.enforce_rls','true',true), set_config('app.current_org_id',$1,true)`, "__NONEXISTENT_ORG__");
  if (none !== 0) {
    failures.push({ check: "冒烟-negative", detail: `enforce+不存在 org 见 ${none}，期望 0（应全部被过滤）` });
  }

  const bypass = await probe(`SELECT set_config('app.enforce_rls','true',true), set_config('app.bypass_rls','true',true)`);
  if (bypass !== expectTotal) {
    failures.push({ check: "冒烟-bypass", detail: `enforce+bypass 见 ${bypass}，期望全量 ${expectTotal}（bypass 分支异常）` });
  }
}

/** ③ null-org 行扫描（12 RLS 表）：enforce_rls=true 时 null 行对所有 org 不可见 = 数据黑洞 */
async function checkNullOrgRows(failures: Failure[]): Promise<void> {
  const unions = RLS_TABLES
    .map((t) => `SELECT '${t}'::text AS t, count(*)::bigint AS c FROM "${t}" WHERE "organizationId" IS NULL`)
    .join(" UNION ALL ");
  const rows = await prismaTxBase.$queryRawUnsafe<Array<{ t: string; c: bigint }>>(unions);
  const offenders = rows.filter((r) => Number(r.c) > 0);
  if (offenders.length > 0) {
    failures.push({
      check: "null-org 黑洞",
      detail: offenders.map((r) => `${r.t}=${Number(r.c)}`).join(", ") + "（阶段 6 deny 后彻底丢失，先 backfill）",
    });
  }
}

/** ④ fail-open 兜底仍在：新连接 enforce_rls 默认应为 NULL/非'true'（没被设成全局默认） */
async function checkFailOpenIntact(failures: Failure[]): Promise<void> {
  const s = await prismaTxBase.$queryRaw<Array<{ v: string | null }>>`
    SELECT current_setting('app.enforce_rls', true) AS v`;
  const v = s[0]?.v ?? null;
  if (v === "true") {
    failures.push({
      check: "fail-open 兜底",
      detail: "新连接 app.enforce_rls 默认已为 'true'（被 ALTER DATABASE/ROLE SET 误设）→ 无上下文连接也强制过滤，提前进入 deny 语义",
    });
  }
}

/**
 * 跑四项巡检收集 failures（可测：dev-test 端点直接调，断言空数组=全绿）。
 * 全程 prismaTxBase 直接操作 DB 层，与 ENABLE_RLS flag 无关——dev（flag-off）也能完整验证。
 */
export async function collectRlsShadowFailures(): Promise<Failure[]> {
  const failures: Failure[] = [];

  // 每项独立 try/catch：一项炸了不影响其他项的巡检
  for (const [name, fn] of [
    ["policy/role", checkPolicyAndRole],
    ["injection-smoke", checkInjectionSmoke],
    ["null-org", checkNullOrgRows],
    ["fail-open", checkFailOpenIntact],
  ] as const) {
    try {
      await fn(failures);
    } catch (e) {
      failures.push({ check: name, detail: `巡检自身抛错：${e instanceof Error ? e.message : String(e)}` });
    }
  }
  return failures;
}

export async function rlsShadowAudit(): Promise<void> {
  const failures = await collectRlsShadowFailures();

  if (failures.length === 0) {
    console.log("[rls-shadow-audit] ✅ 四项巡检全绿（policy/role + 注入冒烟 + null-org + fail-open）");
    return;
  }

  console.warn("[rls-shadow-audit] ⚠️ 异常：", failures.map((f) => `${f.check}: ${f.detail}`).join(" | "));

  // 告警 super_admin（复刻 monitor-organization-null 范式：天粒度幂等，每 6h 跑一天最多一条）
  const superAdmins = await prismaTxBase.user.findMany({
    where: { userRoles: { some: { role: { code: "super_admin" } } } },
    select: { id: true },
  });
  if (superAdmins.length === 0) return;

  const now = new Date();
  const dayKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-${String(now.getUTCDate()).padStart(2, "0")}`;

  const existing = await prismaTxBase.notification.findFirst({
    where: { type: "rls_shadow_alert", relatedType: "rls-shadow-audit", relatedId: dayKey },
    select: { id: true },
  });
  if (existing) return;

  await prismaTxBase.notification.createMany({
    data: superAdmins.map((u) => ({
      userId: u.id,
      type: "rls_shadow_alert",
      title: "⚠️ RLS 影子期巡检告警",
      body: {
        failures: failures.map((f) => ({ check: f.check, detail: f.detail })),
        hint: "阶段 5 影子观察期出现异常。排查后再继续；必要时 prod ENABLE_RLS=false 秒级回滚。详见 docs/cron-catalog.md → rls-shadow-audit",
      },
      relatedType: "rls-shadow-audit",
      relatedId: dayKey,
    })),
  });
}
