import { NextRequest } from "next/server";
import { PrismaClient } from "@prisma/client";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, forbidden, serverError } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";
import {
  getRlsContext,
  runWithRlsContext,
  runWithRlsBypass,
  runScopedTx,
  withRlsInjection,
  __runOutsideRlsContextForTest,
} from "@/lib/prisma-rls-context";
import { __setRlsEnabledForTest } from "@/lib/prisma-rls";

/**
 * POST /api/admin/dev-test-rls-phase1
 *
 * M2.6 阶段 1 — 验证真实代码路径（非代用品；回应 Codex「测真实路径」教训 lessons #195）：
 *   A 上下文管线（flag 无关）：getRlsContext / runWithRlsContext / runWithRlsBypass / runScopedTx 内上下文不变形
 *   B runScopedTx（强制 flag-on）：受限读隔离 / bypass 全量 / 跨 org 写 WITH CHECK 拦 /
 *     原子性 rollback 保持（场景 13 的正向对照：手动激活路径不泄漏）/ 无上下文 fail-closed 抛错
 *   C withRlsInjection 工厂（强制 flag-on，独立 client，经真实 ALS 驱动）：
 *     无上下文直通 / 受限注入只见本 org / bypass 全量 /
 *     【旁路+逃逸双闭】runScopedTx 内误用全局 hook client（factory C4）被守卫抛错
 *     （Codex 第 10 轮「旁路」+ 第 11 轮「原子性逃逸」修复正向对照）
 *   D 阶段 2.5（强制 flag-on，真实 prisma 单例 = withRlsInjection 全局挂载后）：
 *     真实业务查询单例对【非事务 query】按 ALS 自动注入——无上下文直通见全部(D1) /
 *     scope=orgA 只见本 org(D2，与阶段1 此处为2 形成分水岭) / scope=orgB(D3) / bypass 全量(D4) /
 *     事务内误用真实 prisma.xx 仍被守卫抛错(D5，双闭在线)
 *   阶段 4 raw SQL 实证（强制 flag-on，真实 prisma 单例发非事务 $queryRaw）：
 *     scope=orgA 自动注入只见 1(D6) / bypass 见全部 2(D7)——证 raw 与 model op 同被 hook 拦截注入
 *
 * 用 __setRlsEnabledForTest(true) 强开真实注入路径，finally 必复位。
 * 阶段 2+3 全仓裸交互/数组事务已收敛到 runScopedTx，prisma 单例 = withRlsInjection（阶段 2.5 已挂载）。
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

  const TAG = "__M26P1_";
  const ts = Date.now();
  // M2.6 阶段 7：raw 用 DIRECT_URL（superuser），保留「裸 superuser，RLS policy 自动绕过」语义
  // 这是测试端点专用，用于建跨 org fixture / 测旁路场景；业务流走 ems_app 经 factory + hook
  const raw = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
  const factory = withRlsInjection(new PrismaClient());
  const cases: CaseResult[] = [];
  let orgA: { id: string } | null = null;
  let orgB: { id: string } | null = null;
  let campusA: { id: string } | null = null;
  const tagWhere = { name: { startsWith: TAG } };

  try {
    // ===== A. 上下文管线（flag 无关，先测，不强开 RLS）=====

    // A1：handler 已运行在 withAuth 的 runWithRlsContext 内（端到端证据）——
    // admin=super_admin → orgScopeAll → bypass=true 上下文已就位，且与 ctx.orgScopeAll 一致。
    const a1 = getRlsContext();
    cases.push({
      name: "A1 withAuth 已建上下文（admin bypass，端到端接入证据）",
      expected: `present & bypass=${ctx.orgScopeAll}`,
      actual: a1 ? `present & bypass=${a1.bypass}` : "undefined",
      ok: a1 !== undefined && a1.bypass === ctx.orgScopeAll,
    });

    // A2：runWithRlsContext 存受限上下文
    const a2 = await runWithRlsContext({ orgId: "org-x", bypass: false }, async () => getRlsContext());
    cases.push({
      name: "A2 runWithRlsContext 存 {orgId:org-x,bypass:false}",
      expected: "org-x|false",
      actual: `${a2?.orgId}|${a2?.bypass}`,
      ok: a2?.orgId === "org-x" && a2?.bypass === false,
    });

    // A3：runWithRlsBypass 存 bypass 上下文
    const a3 = await runWithRlsBypass(async () => getRlsContext());
    cases.push({
      name: "A3 runWithRlsBypass 存 {bypass:true}",
      expected: "null|true",
      actual: `${a3?.orgId}|${a3?.bypass}`,
      ok: a3?.orgId === null && a3?.bypass === true,
    });

    // 现在强开 RLS，测真实注入（B/C/A4）
    __setRlsEnabledForTest(true);

    // 建 fixture（裸 superuser，RLS fail-open 不拦）
    orgA = await raw.organization.create({
      data: { name: `${TAG}OrgA_${ts}`, code: `${TAG}A_${ts}`, type: "franchisee", status: 1 },
      select: { id: true },
    });
    orgB = await raw.organization.create({
      data: { name: `${TAG}OrgB_${ts}`, code: `${TAG}B_${ts}`, type: "franchisee", status: 1 },
      select: { id: true },
    });
    await raw.$executeRawUnsafe(
      `INSERT INTO students (id,name,"updatedAt","organizationId") VALUES ($1,$2,now(),$3)`,
      `${TAG}sa_${ts}`, `${TAG}A`, orgA.id,
    );
    await raw.$executeRawUnsafe(
      `INSERT INTO students (id,name,"updatedAt","organizationId") VALUES ($1,$2,now(),$3)`,
      `${TAG}sb_${ts}`, `${TAG}B`, orgB.id,
    );
    // campusA 归属 orgA（raw 无 withOrgDerivation extension → 显式写 org）——供 B8 的 class.create 经 campusId 派生 orgA
    campusA = await raw.campus.create({
      data: { name: `${TAG}CampusA_${ts}`, organizationId: orgA.id },
      select: { id: true },
    });

    // A4：runScopedTx 内上下文不变形——orgId/bypass 原样保留（不再注入 suppress 开关）
    const a4 = await runWithRlsContext({ orgId: orgA.id, bypass: false }, async () =>
      runScopedTx(async () => {
        const c = getRlsContext();
        return `${c?.orgId}|${c?.bypass}`;
      }),
    );
    cases.push({
      name: "A4 runScopedTx 内上下文不变形（orgId 原样保留）",
      expected: `${orgA.id}|false`,
      actual: String(a4),
      ok: a4 === `${orgA.id}|false`,
    });

    // ===== B. runScopedTx 真实注入（flag-on）=====

    // B1：scope=orgA 读只见 1
    const b1 = await runWithRlsContext({ orgId: orgA.id, bypass: false }, async () =>
      runScopedTx(async (tx) => tx.student.count({ where: tagWhere })),
    );
    cases.push({ name: "B1 runScopedTx scope=orgA 读只见 1", expected: "1", actual: String(b1), ok: b1 === 1 });

    // B2：scope=orgB 读只见 1
    const b2 = await runWithRlsContext({ orgId: orgB.id, bypass: false }, async () =>
      runScopedTx(async (tx) => tx.student.count({ where: tagWhere })),
    );
    cases.push({ name: "B2 runScopedTx scope=orgB 读只见 1", expected: "1", actual: String(b2), ok: b2 === 1 });

    // B3：bypass 读全部 2
    const b3 = await runWithRlsBypass(async () =>
      runScopedTx(async (tx) => tx.student.count({ where: tagWhere })),
    );
    cases.push({ name: "B3 runScopedTx bypass 读全部 2", expected: "2", actual: String(b3), ok: b3 === 2 });

    // B4：scope=orgA 跨 org 写 orgB → WITH CHECK 拦
    let b4Blocked = false;
    let b4Err = "";
    try {
      await runWithRlsContext({ orgId: orgA.id, bypass: false }, async () =>
        runScopedTx(async (tx) => {
          await tx.student.create({ data: { id: `${TAG}xw_${ts}`, name: `${TAG}XW`, organizationId: orgB!.id } });
        }),
      );
    } catch (e) {
      b4Blocked = true;
      b4Err = e instanceof Error ? e.message.slice(0, 50).replace(/\s+/g, " ") : "";
    }
    cases.push({ name: `B4 runScopedTx scope=orgA 写 orgB 被 WITH CHECK 拦（${b4Err}）`, expected: "blocked=true", actual: `blocked=${b4Blocked}`, ok: b4Blocked === true });

    // B5：原子性 — 事务内 throw 应 rollback（场景13 正向对照：手动激活路径不泄漏）
    const b5Id = `${TAG}atom_${ts}`;
    const ROLLBACK = "__M26P1_rollback__";
    let b5Sentinel = false;
    let b5Unexpected = "";
    try {
      await runWithRlsContext({ orgId: orgA.id, bypass: false }, async () =>
        runScopedTx(async (tx) => {
          await tx.student.create({ data: { id: b5Id, name: `${TAG}ATOM`, organizationId: orgA!.id } });
          throw new Error(ROLLBACK);
        }),
      );
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes(ROLLBACK)) b5Sentinel = true;
      else b5Unexpected = msg.slice(0, 80).replace(/\s+/g, " ");
    }
    const b5Leak = await raw.student.count({ where: { id: b5Id } });
    const b5Conclusion = !b5Sentinel
      ? `create 路径异常（${b5Unexpected}）`
      : b5Leak === 0
        ? "rollback 生效（leakRows=0）→ runScopedTx 手动激活保持原子性"
        : "泄漏（leakRows=1）→ runScopedTx 原子性被破坏，须重审";
    cases.push({
      name: `B5 runScopedTx 原子性：${b5Conclusion}`,
      expected: "sawIntentional=true & leakRows=0",
      actual: `sawIntentional=${b5Sentinel} leakRows=${b5Leak}`,
      ok: b5Sentinel === true && b5Leak === 0,
    });

    // B6：无上下文调 runScopedTx（flag-on，storage.exit 脱离 withAuth 上下文）→ fail-closed 抛错（铁律 12）
    let b6Threw = false;
    let b6Msg = "";
    try {
      await __runOutsideRlsContextForTest(async () =>
        runScopedTx(async (tx) => tx.student.count({ where: tagWhere })),
      );
    } catch (e) {
      b6Threw = true;
      b6Msg = e instanceof Error ? e.message : "";
    }
    cases.push({
      name: "B6 无上下文 runScopedTx fail-closed 抛错",
      expected: "threw=true 且含「缺少 RLS 上下文」",
      actual: `threw=${b6Threw} msg=${b6Msg.slice(0, 30)}`,
      ok: b6Threw === true && b6Msg.includes("缺少 RLS 上下文"),
    });

    // B7：无鉴权回调/cron 修复模式（Codex 第 12 轮）——脱离 ALS 上下文（等价 notify/cron），
    // 但显式包 runWithRlsBypass → runScopedTx 不再抛错、且跨 org 可见全部 2（"看全部"）。
    // 这是支付 notify 路由 + expire-payments cron 的修复正向对照。
    let b7Cnt = -1;
    let b7Err = "";
    try {
      b7Cnt = await __runOutsideRlsContextForTest(async () =>
        runWithRlsBypass(async () =>
          runScopedTx(async (tx) => tx.student.count({ where: tagWhere })),
        ),
      );
    } catch (e) {
      b7Err = e instanceof Error ? e.message.slice(0, 40) : String(e);
    }
    cases.push({
      name: `B7 无上下文+runWithRlsBypass→runScopedTx 成功跨org见全部（notify/cron 修复对照）${b7Err ? `（误抛:${b7Err}）` : ""}`,
      expected: "cnt=2 不抛错",
      actual: `cnt=${b7Cnt} err=${b7Err || "none"}`,
      ok: b7Cnt === 2 && b7Err === "",
    });

    // B8：RLS 强开 + 真实 runScopedTx(scope=orgA) 内对真实业务表 tx.class.create【不传 organizationId】→
    //   prismaTxBase 的 withOrgDerivation 经 campusId 派生注入 orgA → 注入值===current_org → WITH CHECK 通过 → 写成功。
    //   这是 Codex 第 13-15 轮关切的直接正向实证（真实 runScopedTx + 真实 RLS 激活 + 真实 withOrgDerivation 三者协同）：
    //   M2.6 把事务收敛进 runScopedTx 后，事务体内缺显式 org 的 create 不会被 WITH CHECK 拒，反而被自动补正确 org。
    //   与 B4（显式跨 org 写被 WITH CHECK 拦）成对——B4 证「错的被拦」，B8 证「对的放行且 org 自动补全」。
    const b8No = `${TAG}cls_${ts}`;
    let b8Org = "";
    let b8Err = "";
    try {
      await runWithRlsContext({ orgId: orgA.id, bypass: false }, async () =>
        runScopedTx(async (tx) => {
          await tx.class.create({ data: { no: b8No, name: `${TAG}CLS`, campusId: campusA!.id, status: 0 } });
        }),
      );
      const c = await raw.class.findFirst({ where: { no: b8No }, select: { organizationId: true } });
      b8Org = c?.organizationId ?? "NULL";
    } catch (e) {
      b8Err = e instanceof Error ? e.message.slice(0, 60).replace(/\s+/g, " ") : String(e);
    }
    cases.push({
      name: `B8 runScopedTx+RLS强开 内 tx.class.create 不传 org → withOrgDerivation 注入 + WITH CHECK 通过`,
      expected: `写成功 & 落 org=${orgA.id}`,
      actual: `org=${b8Org} err=${b8Err || "none"}`,
      ok: b8Org === orgA.id && b8Err === "",
    });

    // B9：M2.6 批2C 实证 —— RLS 强开 + 真实 runScopedTx(scope=orgA) 内 tx.student.create + tx.lead.create【均不传 org】。
    //   Student/Lead 与 Class 共用同一派生 case（campusId → getOrgIdByCampus 否则 HQ，见 prisma-org-extension deriveOrgId）：
    //   withOrgDerivation 经 campusA 派生注入 orgA → 注入值===current_org → WITH CHECK 通过 → 双行落 orgA。
    //   直接复刻 createLead/createStudent 的事务写模式（student.create + lead.create），与 B8(class) 同机制、覆盖批2C 写表。
    const b9StuName = `${TAG}B9STU_${ts}`;
    let b9StuOrg = "";
    let b9LeadOrg = "";
    let b9Err = "";
    try {
      await runWithRlsContext({ orgId: orgA.id, bypass: false }, async () =>
        runScopedTx(async (tx) => {
          const stu = await tx.student.create({ data: { name: b9StuName, campusId: campusA!.id } });
          await tx.lead.create({ data: { studentId: stu.id, campusId: campusA!.id } });
        }),
      );
      const s = await raw.student.findFirst({ where: { name: b9StuName }, select: { id: true, organizationId: true } });
      b9StuOrg = s?.organizationId ?? "NULL";
      if (s) {
        const l = await raw.lead.findUnique({ where: { studentId: s.id }, select: { organizationId: true } });
        b9LeadOrg = l?.organizationId ?? "NULL";
      }
    } catch (e) {
      b9Err = e instanceof Error ? e.message.slice(0, 60).replace(/\s+/g, " ") : String(e);
    }
    cases.push({
      name: `B9 批2C: runScopedTx+RLS强开 内 tx.student.create+tx.lead.create 不传 org → 双行经 campusId 派生落 orgA + WITH CHECK 通过`,
      expected: `student & lead 均落 org=${orgA.id}`,
      actual: `stuOrg=${b9StuOrg} leadOrg=${b9LeadOrg} err=${b9Err || "none"}`,
      ok: b9StuOrg === orgA.id && b9LeadOrg === orgA.id && b9Err === "",
    });
    // B9 即时清理：B9 写入的 student/lead 带 TAG 前缀，若留到 C 段会污染「按 TAG 统计学生数」的断言（C1/C2/C3/C5 基线=2）。
    // 先删 lead（studentId FK 引用）再删 student。finally 块仍兜底。
    await raw.lead.deleteMany({ where: { student: { name: b9StuName } } }).catch(() => {});
    await raw.student.deleteMany({ where: { name: b9StuName } }).catch(() => {});

    // B10：M2.6 批2D 实证 —— RLS 强开 + 真实 runScopedTx(scope=orgA) 内 tx.homework.create【不传 org】。
    //   Homework 走【独有的派生 case】：data.classId → getOrgIdByClass（与 B8/B9 的 campusId → getOrgIdByCampus 是不同代码路径）。
    //   先用 raw 建 class(显式 org=orgA) + user 夹具，runScopedTx 内 tx.homework.create 经 classId 反查 class.org 注入 orgA →
    //   注入值===current_org → WITH CHECK 通过 → homework 落 orgA。直接复刻 createHomework 的事务写模式，覆盖批2D 唯一 RLS 写表。
    const b10No = `${TAG}B10CLS_${ts}`;
    const b10Title = `${TAG}B10HW_${ts}`;
    const b10User = `${TAG}B10U_${ts}`;
    let b10HwOrg = "";
    let b10Err = "";
    try {
      const cls = await raw.class.create({
        data: { no: b10No, name: `${TAG}B10CLS`, campusId: campusA!.id, organizationId: orgA.id, status: 0 },
        select: { id: true },
      });
      const usr = await raw.user.create({
        data: { username: b10User, passwordHash: "x", nickname: `${TAG}B10U` },
        select: { id: true },
      });
      await runWithRlsContext({ orgId: orgA.id, bypass: false }, async () =>
        runScopedTx(async (tx) => {
          await tx.homework.create({ data: { classId: cls.id, creatorId: usr.id, title: b10Title } });
        }),
      );
      const hw = await raw.homework.findFirst({ where: { title: b10Title }, select: { organizationId: true } });
      b10HwOrg = hw?.organizationId ?? "NULL";
    } catch (e) {
      b10Err = e instanceof Error ? e.message.slice(0, 60).replace(/\s+/g, " ") : String(e);
    }
    cases.push({
      name: `B10 批2D: runScopedTx+RLS强开 内 tx.homework.create 不传 org → 经 classId→getOrgIdByClass 派生落 orgA + WITH CHECK 通过`,
      expected: `homework 落 org=${orgA.id}`,
      actual: `hwOrg=${b10HwOrg} err=${b10Err || "none"}`,
      ok: b10HwOrg === orgA.id && b10Err === "",
    });
    // B10 即时清理：homework 引用 class+user，必须先删（否则 finally 删 campusA 时 class FK 阻塞）。顺序 homework→class→user。
    await raw.homework.deleteMany({ where: { title: b10Title } }).catch(() => {});
    await raw.class.deleteMany({ where: { no: b10No } }).catch(() => {});
    await raw.user.deleteMany({ where: { username: b10User } }).catch(() => {});

    // B11：M2.6 批2E 实证 —— RLS 强开 + 真实 runScopedTx(scope=orgA) 内 tx.agreement.create【不传 org】。
    //   Agreement 走【data.orderId → getOrgIdByOrder】派生 case（读 order.organizationId）：与 Payment 同函数，
    //   但 Agreement 是独立 model 分支，且为批2E 转期 settle 路径（voidAndReplaceAgreementsForPeriod）唯一新增 RLS 写表。
    //   先用 raw 建 student+order(均显式 org=orgA) 夹具，runScopedTx 内 tx.agreement.create 经 orderId 反查 order.org 注入 orgA →
    //   注入值===current_org → WITH CHECK 通过 → agreement 落 orgA。直接复刻转期 settle 的事务写模式，覆盖批2E 关键派生。
    const b11Stu = `${TAG}B11STU_${ts}`;
    const b11OrderNo = `${TAG}B11ORD_${ts}`;
    const b11AgNo = `${TAG}B11AG_${ts}`;
    let b11AgOrg = "";
    let b11Err = "";
    try {
      const stu = await raw.student.create({
        data: { name: b11Stu, campusId: campusA!.id, organizationId: orgA.id },
        select: { id: true },
      });
      const ord = await raw.order.create({
        data: { no: b11OrderNo, studentId: stu.id, campusId: campusA!.id, organizationId: orgA.id },
        select: { id: true },
      });
      await runWithRlsContext({ orgId: orgA.id, bypass: false }, async () =>
        runScopedTx(async (tx) => {
          await tx.agreement.create({ data: { orderId: ord.id, agreementNo: b11AgNo } });
        }),
      );
      const ag = await raw.agreement.findFirst({ where: { agreementNo: b11AgNo }, select: { organizationId: true } });
      b11AgOrg = ag?.organizationId ?? "NULL";
    } catch (e) {
      b11Err = e instanceof Error ? e.message.slice(0, 60).replace(/\s+/g, " ") : String(e);
    }
    cases.push({
      name: `B11 批2E: runScopedTx+RLS强开 内 tx.agreement.create 不传 org → 经 orderId→getOrgIdByOrder 派生落 orgA + WITH CHECK 通过`,
      expected: `agreement 落 org=${orgA.id}`,
      actual: `agOrg=${b11AgOrg} err=${b11Err || "none"}`,
      ok: b11AgOrg === orgA.id && b11Err === "",
    });
    // B11 即时清理：agreement 引用 order，order 引用 student；顺序 agreement→order→student（finally 仍兜底）。
    await raw.agreement.deleteMany({ where: { agreementNo: b11AgNo } }).catch(() => {});
    await raw.order.deleteMany({ where: { no: b11OrderNo } }).catch(() => {});
    await raw.student.deleteMany({ where: { name: b11Stu } }).catch(() => {});

    // ===== C. withRlsInjection 工厂（flag-on，挂独立 client，经真实 ALS 驱动）=====

    // C1：真正脱离 ALS（storage.exit）→ 工厂 !c 直通
    // M2.6 阶段 7 起预期反转：DATABASE_URL 切非 superuser ems_app 后，直通 query(args) 走默认连接（无 set_config）
    //   → policy ②③ 段全 false → deny 0 行。这是 lessons #209 根治的目标行为（不是 bug）。
    //   阶段 7 前（superuser）此处 cnt=2 / 阶段 7 后此处 cnt=0。
    const c1 = await __runOutsideRlsContextForTest(async () => {
      const seen = getRlsContext();
      const cnt = await factory.student.count({ where: tagWhere });
      return { seenUndefined: seen === undefined, cnt };
    });
    cases.push({
      name: "C1 工厂无上下文（storage.exit）直通见 0（阶段7 ems_app 硬隔离生效，#209 根治）",
      expected: "seenUndefined=true & 0",
      actual: `seenUndefined=${c1.seenUndefined} & ${c1.cnt}`,
      ok: c1.seenUndefined === true && c1.cnt === 0,
    });

    // C2：scope=orgA → 自动注入只见 1
    const c2 = await runWithRlsContext({ orgId: orgA.id, bypass: false }, async () =>
      factory.student.count({ where: tagWhere }),
    );
    cases.push({ name: "C2 工厂 scope=orgA 自动注入只见 1", expected: "1", actual: String(c2), ok: c2 === 1 });

    // C3：bypass → 见全部 2
    const c3 = await runWithRlsContext({ orgId: null, bypass: true }, async () =>
      factory.student.count({ where: tagWhere }),
    );
    cases.push({ name: "C3 工厂 bypass 见全部 2", expected: "2", actual: String(c3), ok: c3 === 2 });

    // C4：【旁路+逃逸双闭】runScopedTx 内误用「带 hook+守卫的全局 client」（factory 模拟阶段 2.5 的 prisma 单例）——
    // 旧 v1 suppressAutoInject 直通 → superuser 见全部 2（旁路）；旧 v2 hook 注入 → scope 住见 1（仍另连接逃逸外层事务）；
    // 现 v3：守卫（withRlsInjection 首行）检测 inScopedTx → 直接抛错，操作根本不执行 → 既不旁路也不逃逸。
    let c4Threw = false;
    let c4Msg = "";
    try {
      await runWithRlsContext({ orgId: orgA.id, bypass: false }, async () =>
        runScopedTx(async () => factory.student.count({ where: tagWhere })),
      );
    } catch (e) {
      c4Threw = true;
      c4Msg = e instanceof Error ? e.message : "";
    }
    cases.push({
      name: "C4 双闭：runScopedTx 内误用全局 hook client 被守卫抛错（不旁路/不逃逸）",
      expected: "threw=true 且含「事务内使用全局 prisma」",
      actual: `threw=${c4Threw} msg=${c4Msg.slice(0, 24)}`,
      ok: c4Threw === true && c4Msg.includes("事务内使用全局 prisma"),
    });

    // ===== D. 阶段 2.5 — 真实 prisma 单例已挂 withRlsInjection（全局挂载生效的直接实证）=====
    // 阶段 1 时 prisma = withScopedTxGuard（纯守卫无注入），事务外查询见全部；
    // 阶段 2.5 把 prisma.ts 改为 withRlsInjection(prismaTxBase) 后，全仓 service import 的【同一】
    // 业务查询单例对【非事务 query】按 ALS 上下文自动注入隔离。以下用真实 prisma（非独立 factory）验证。

    // D1：真正脱离 ALS（storage.exit）→ 真实 prisma !c 直通
    // M2.6 阶段 7：同 C1，DATABASE_URL 切 ems_app 后预期反转 cnt=0（lessons #209 根治）
    const d1 = await __runOutsideRlsContextForTest(async () =>
      prisma.student.count({ where: tagWhere }),
    );
    cases.push({ name: "D1 真实 prisma 无上下文(storage.exit) 见 0（阶段7 ems_app 硬隔离，#209 根治）", expected: "0", actual: String(d1), ok: d1 === 0 });

    // D2：scope=orgA → 真实 prisma 自动注入只见 1（阶段 2.5 与阶段 1 的行为分水岭：阶段 1 此处 == 2）
    const d2 = await runWithRlsContext({ orgId: orgA.id, bypass: false }, async () =>
      prisma.student.count({ where: tagWhere }),
    );
    cases.push({ name: "D2 真实 prisma scope=orgA 自动注入只见 1（阶段 2.5 全局挂载生效）", expected: "1", actual: String(d2), ok: d2 === 1 });

    // D3：scope=orgB → 只见 1
    const d3 = await runWithRlsContext({ orgId: orgB.id, bypass: false }, async () =>
      prisma.student.count({ where: tagWhere }),
    );
    cases.push({ name: "D3 真实 prisma scope=orgB 自动注入只见 1", expected: "1", actual: String(d3), ok: d3 === 1 });

    // D4：bypass → 见全部 2
    const d4 = await runWithRlsContext({ orgId: null, bypass: true }, async () =>
      prisma.student.count({ where: tagWhere }),
    );
    cases.push({ name: "D4 真实 prisma bypass 见全部 2", expected: "2", actual: String(d4), ok: d4 === 2 });

    // D5：事务内误用真实 prisma.xx → 守卫抛错（withRlsInjection 首行 assertNoStrayQueryInScopedTx，旁路+逃逸双闭仍在线）
    let d5Threw = false;
    let d5Msg = "";
    try {
      await runWithRlsContext({ orgId: orgA.id, bypass: false }, async () =>
        runScopedTx(async () => prisma.student.count({ where: tagWhere })),
      );
    } catch (e) {
      d5Threw = true;
      d5Msg = e instanceof Error ? e.message : "";
    }
    cases.push({
      name: "D5 事务内误用真实 prisma.xx 被守卫抛错（双闭仍在线）",
      expected: "threw=true 且含「事务内使用全局 prisma」",
      actual: `threw=${d5Threw} msg=${d5Msg.slice(0, 16)}`,
      ok: d5Threw === true && d5Msg.includes("事务内使用全局 prisma"),
    });

    // ===== 阶段 4 — raw SQL 自动注入实证（D6/D7）=====
    // 阶段 4 审计主题是 raw SQL：$queryRaw/$executeRaw 与 model op 共用同一 $allOperations hook
    //（prisma-rls-context.ts:17/209 的「hook 内 raw 必须用 base 闭包否则无限递归」即反证 raw 会再进 hook）。
    // D2-D5 仅用 model op（prisma.student.count）证挂载；此处用真实 prisma 单例发【非事务 raw $queryRaw】，
    // 直接实证 raw 同样被 hook 拦截 → 按 ALS 自动注入 set_config（scoped 只见本 org / bypass 见全部）。
    // 这把全仓 12 处业务 raw SQL「在 ALS 上下文内即被正确注入隔离」从推理升级为实证。

    // D6：scope=orgA → 真实 prisma.$queryRaw 自动注入只见 1（raw op 与 model op 同被 hook 拦截）
    const d6Rows = await runWithRlsContext({ orgId: orgA.id, bypass: false }, async () =>
      prisma.$queryRaw<Array<{ cnt: bigint }>>`SELECT count(*)::bigint AS cnt FROM students WHERE name LIKE ${TAG + "%"}`,
    );
    const d6 = Number(d6Rows[0]?.cnt ?? -1);
    cases.push({ name: "D6 真实 prisma.$queryRaw scope=orgA 自动注入只见 1（raw 也走 hook）", expected: "1", actual: String(d6), ok: d6 === 1 });

    // D7：bypass → 真实 prisma.$queryRaw 见全部 2（raw 注入 bypass 分支）
    const d7Rows = await runWithRlsBypass(async () =>
      prisma.$queryRaw<Array<{ cnt: bigint }>>`SELECT count(*)::bigint AS cnt FROM students WHERE name LIKE ${TAG + "%"}`,
    );
    const d7 = Number(d7Rows[0]?.cnt ?? -1);
    cases.push({ name: "D7 真实 prisma.$queryRaw bypass 见全部 2（raw 注入 bypass 分支）", expected: "2", actual: String(d7), ok: d7 === 2 });

    const total = cases.length;
    const passed = cases.filter((c) => c.ok).length;
    return success({ summary: "M2.6 阶段1 RLS 上下文管线 + runScopedTx + 工厂", cases, total, passed, allOk: passed === total });
  } catch (e) {
    return serverError(e, "阶段1 验证失败");
  } finally {
    // 复位 flag（关键：避免污染后续请求）
    __setRlsEnabledForTest(false);
    // B10 兜底：homework 经 classId/creatorId FK 引用 class/user，必须先删 homework 再删 class/user
    await raw.homework.deleteMany({ where: { title: { startsWith: TAG } } }).catch(() => {});
    await raw.class.deleteMany({ where: { no: { startsWith: TAG } } }).catch(() => {});
    await raw.user.deleteMany({ where: { username: { startsWith: TAG } } }).catch(() => {});
    // B11 兜底：agreement 经 orderId FK 引用 order，order 经 studentId/campusId FK 引用 student/campus；
    // 必须先删 agreement 再删 order，且都早于 student/campus 删除。
    await raw.agreement.deleteMany({ where: { agreementNo: { startsWith: TAG } } }).catch(() => {});
    await raw.order.deleteMany({ where: { no: { startsWith: TAG } } }).catch(() => {});
    // B9 清理：lead 经 studentId FK 引用 student，必须先删 lead 再删 student
    await raw.lead.deleteMany({ where: { student: { name: { startsWith: TAG } } } }).catch(() => {});
    await raw.student.deleteMany({ where: { name: { startsWith: TAG } } }).catch(() => {});
    if (campusA) await raw.campus.delete({ where: { id: campusA.id } }).catch(() => {});
    if (orgA) await raw.organization.delete({ where: { id: orgA.id } }).catch(() => {});
    if (orgB) await raw.organization.delete({ where: { id: orgB.id } }).catch(() => {});
    await raw.$disconnect();
    await factory.$disconnect();
  }
}

export const POST = withAuth(handlePost, { permission: "settings:write" });
