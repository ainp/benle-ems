import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, forbidden, serverError } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";
import type { OrgScopeInput } from "@/lib/org-scope";

import {
  queryHolidays,
  createHoliday,
  updateHoliday,
  deleteHoliday,
} from "@/services/holiday.service";

interface CaseResult {
  name: string;
  expected: string;
  actual: string;
  ok: boolean;
}

const TAG = "__M25HOLCRUD_";

async function handlePost(_req: NextRequest, ctx: AuthContext) {
  const dbUrl = process.env.DATABASE_URL ?? "";
  if (dbUrl.includes("ems_prod")) {
    return forbidden("dev-only 测试端点（检测到 prod DATABASE_URL）");
  }
  if (!isSuperAdmin(ctx.roles)) {
    return forbidden("仅 super_admin 可调用");
  }

  const cases: CaseResult[] = [];
  const push = (name: string, expected: unknown, actual: unknown, ok: boolean) => {
    cases.push({ name, expected: String(expected), actual: String(actual), ok });
  };
  const errMsg = async (fn: () => Promise<unknown>): Promise<string> => {
    try {
      await fn();
      return "no-throw";
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  };

  let orgA: { id: string } | null = null;
  let orgB: { id: string } | null = null;
  let campusA: { id: string } | null = null;
  let campusB: { id: string } | null = null;
  let holidayA: { id: string } | null = null; // campusA 私有
  let holidayB: { id: string } | null = null; // campusB 私有
  let holidayGlobal: { id: string } | null = null; // campusId=null 全局
  let holidayADel: { id: string } | null = null; // campusA 私有，专供删除成功 case

  const ts = Date.now();
  const year = 2099;

  try {
    // ====== 测试夹具：2 org + 2 campus + 3 假期 ======
    orgA = await prisma.organization.create({
      data: { name: `${TAG}OrgA_${ts}`, code: `${TAG}A_${ts}`, type: "franchisee", status: 1 },
      select: { id: true },
    });
    orgB = await prisma.organization.create({
      data: { name: `${TAG}OrgB_${ts}`, code: `${TAG}B_${ts}`, type: "franchisee", status: 1 },
      select: { id: true },
    });
    campusA = await prisma.campus.create({
      data: { name: `${TAG}CA_${ts}`, organizationId: orgA.id, status: 1 },
      select: { id: true },
    });
    campusB = await prisma.campus.create({
      data: { name: `${TAG}CB_${ts}`, organizationId: orgB.id, status: 1 },
      select: { id: true },
    });

    const mkHoliday = (name: string, campusId: string | null) =>
      prisma.holiday.create({
        data: {
          name: `${TAG}${name}_${ts}`,
          startDate: new Date(Date.UTC(year, 0, 1)),
          endDate: new Date(Date.UTC(year, 0, 3)),
          level: 1,
          year,
          campusId,
          sort: 0,
          status: 1,
        },
        select: { id: true },
      });
    holidayA = await mkHoliday("HA", campusA.id);
    holidayB = await mkHoliday("HB", campusB.id);
    holidayGlobal = await mkHoliday("HG", null);
    holidayADel = await mkHoliday("HADEL", campusA.id);

    const aScope: OrgScopeInput = { orgIds: [orgA.id], orgScopeAll: false };
    const superScope: OrgScopeInput = { orgIds: [], orgScopeAll: true };

    // ====== queryHolidays ======
    // Case1: aScope 查本年 → 看到 holidayA + holidayGlobal，看不到 holidayB
    {
      const rows = await queryHolidays(aScope, { year });
      const ids = new Set(rows.map((r) => r.id));
      const ok =
        ids.has(holidayA.id) &&
        ids.has(holidayGlobal.id) &&
        !ids.has(holidayB.id);
      push(
        "Case1 queryHolidays(aScope) 见本org私有+全局、不见他org私有",
        "A✓ Global✓ B✗",
        `A=${ids.has(holidayA.id)} G=${ids.has(holidayGlobal.id)} B=${ids.has(holidayB.id)}`,
        ok,
      );
    }
    // Case2: aScope 传他人 org campusB → fail-safe 只返回全局，不泄露 holidayB
    {
      const rows = await queryHolidays(aScope, { year, campusId: campusB.id });
      const ids = new Set(rows.map((r) => r.id));
      const ok = ids.has(holidayGlobal.id) && !ids.has(holidayB.id) && !ids.has(holidayA.id);
      push(
        "Case2 queryHolidays(aScope, 他org campusB) fail-safe 仅全局",
        "Global✓ B✗ A✗",
        `G=${ids.has(holidayGlobal.id)} B=${ids.has(holidayB.id)} A=${ids.has(holidayA.id)}`,
        ok,
      );
    }
    // Case3: super(orgScopeAll) 查 → A/B/Global 全见
    {
      const rows = await queryHolidays(superScope, { year });
      const ids = new Set(rows.map((r) => r.id));
      const ok = ids.has(holidayA.id) && ids.has(holidayB.id) && ids.has(holidayGlobal.id);
      push(
        "Case3 queryHolidays(super) 全见 A/B/Global",
        "A✓ B✓ Global✓",
        `A=${ids.has(holidayA.id)} B=${ids.has(holidayB.id)} G=${ids.has(holidayGlobal.id)}`,
        ok,
      );
    }

    // ====== createHoliday ======
    const baseInput = {
      name: `${TAG}NEW_${ts}`,
      startDate: `${year}-02-01`,
      endDate: `${year}-02-03`,
      level: 1 as const,
      year,
      sort: 0,
      status: 1,
    };
    // Case4: aScope create 他人 org campusB → 拒绝
    {
      const m = await errMsg(() => createHoliday({ ...baseInput, campusId: campusB!.id }, aScope));
      push("Case4 createHoliday(aScope, campusB) → 拒绝", "无权操作该校区", m, m === "无权操作该校区");
    }
    // Case5: aScope create 全局（campusId 空）→ 拒绝
    {
      const m = await errMsg(() => createHoliday({ ...baseInput, campusId: null }, aScope));
      push("Case5 createHoliday(aScope, 全局) → 拒绝", "无权创建全局假期", m, m === "无权创建全局假期");
    }
    // Case6: aScope create 本 org campusA → 成功
    {
      try {
        const h = await createHoliday({ ...baseInput, name: `${TAG}NEWA_${ts}`, campusId: campusA!.id }, aScope);
        push("Case6 createHoliday(aScope, campusA) → 成功", "created", h.id ? "created" : "null", !!h.id);
      } catch (e) {
        push("Case6 createHoliday(aScope, campusA) → 成功", "created", e instanceof Error ? e.message : String(e), false);
      }
    }
    // Case7: super create 全局 → 成功
    {
      try {
        const h = await createHoliday({ ...baseInput, name: `${TAG}NEWG_${ts}`, campusId: null }, superScope);
        push("Case7 createHoliday(super, 全局) → 成功", "created", h.id ? "created" : "null", !!h.id);
      } catch (e) {
        push("Case7 createHoliday(super, 全局) → 成功", "created", e instanceof Error ? e.message : String(e), false);
      }
    }

    // ====== updateHoliday ======
    // Case8: aScope update 他人 org holidayB → 拒绝（假期不存在）
    {
      const m = await errMsg(() => updateHoliday(holidayB!.id, { remark: "x" }, aScope));
      push("Case8 updateHoliday(aScope, holidayB) → 拒绝", "假期不存在", m, m === "假期不存在");
    }
    // Case9: aScope update 全局 holidayGlobal → 拒绝（受限不可改全局）
    {
      const m = await errMsg(() => updateHoliday(holidayGlobal!.id, { remark: "x" }, aScope));
      push("Case9 updateHoliday(aScope, 全局) → 拒绝", "假期不存在", m, m === "假期不存在");
    }
    // Case10: aScope update 本 org holidayA 改 campusId=campusB → 拒绝（堵迁移到他org）
    {
      const m = await errMsg(() => updateHoliday(holidayA!.id, { campusId: campusB!.id }, aScope));
      push("Case10 updateHoliday(aScope, holidayA→campusB) → 拒绝", "无权操作该校区", m, m === "无权操作该校区");
    }
    // Case11: aScope update 本 org holidayA → 成功
    {
      try {
        await updateHoliday(holidayA!.id, { remark: `${TAG}upd` }, aScope);
        const fresh = await prisma.holiday.findUnique({ where: { id: holidayA!.id }, select: { remark: true } });
        const ok = fresh?.remark === `${TAG}upd`;
        push("Case11 updateHoliday(aScope, holidayA) → 成功", `${TAG}upd`, fresh?.remark ?? "null", ok);
      } catch (e) {
        push("Case11 updateHoliday(aScope, holidayA) → 成功", `${TAG}upd`, e instanceof Error ? e.message : String(e), false);
      }
    }
    // Case12: super update 他人 org holidayB → 成功
    {
      try {
        await updateHoliday(holidayB!.id, { remark: `${TAG}supd` }, superScope);
        const fresh = await prisma.holiday.findUnique({ where: { id: holidayB!.id }, select: { remark: true } });
        const ok = fresh?.remark === `${TAG}supd`;
        push("Case12 updateHoliday(super, holidayB) → 成功", `${TAG}supd`, fresh?.remark ?? "null", ok);
      } catch (e) {
        push("Case12 updateHoliday(super, holidayB) → 成功", `${TAG}supd`, e instanceof Error ? e.message : String(e), false);
      }
    }

    // ====== deleteHoliday ======
    // Case13: aScope delete 他人 org holidayB → 拒绝
    {
      const m = await errMsg(() => deleteHoliday(holidayB!.id, aScope));
      push("Case13 deleteHoliday(aScope, holidayB) → 拒绝", "假期不存在", m, m === "假期不存在");
    }
    // Case14: aScope delete 全局 holidayGlobal → 拒绝
    {
      const m = await errMsg(() => deleteHoliday(holidayGlobal!.id, aScope));
      push("Case14 deleteHoliday(aScope, 全局) → 拒绝", "假期不存在", m, m === "假期不存在");
    }
    // Case15: aScope delete 本 org holidayADel → 成功（软删除 deletedAt 落值）
    {
      try {
        await deleteHoliday(holidayADel!.id, aScope);
        const fresh = await prisma.holiday.findUnique({ where: { id: holidayADel!.id }, select: { deletedAt: true } });
        const ok = fresh?.deletedAt != null;
        push("Case15 deleteHoliday(aScope, holidayADel) → 成功软删", "deletedAt!=null", fresh?.deletedAt ? "deleted" : "null", ok);
      } catch (e) {
        push("Case15 deleteHoliday(aScope, holidayADel) → 成功软删", "deleted", e instanceof Error ? e.message : String(e), false);
      }
    }
    // Case16: super delete 全局 holidayGlobal → 成功
    {
      try {
        await deleteHoliday(holidayGlobal!.id, superScope);
        const fresh = await prisma.holiday.findUnique({ where: { id: holidayGlobal!.id }, select: { deletedAt: true } });
        const ok = fresh?.deletedAt != null;
        push("Case16 deleteHoliday(super, 全局) → 成功软删", "deletedAt!=null", fresh?.deletedAt ? "deleted" : "null", ok);
      } catch (e) {
        push("Case16 deleteHoliday(super, 全局) → 成功软删", "deleted", e instanceof Error ? e.message : String(e), false);
      }
    }

    const allOk = cases.every((c) => c.ok);
    const summary = allOk
      ? "🎉 holiday CRUD org 隔离 dev 全部断言通过"
      : `❌ 有 ${cases.filter((c) => !c.ok).length} 项失败`;

    return success({ summary, total: cases.length, passed: cases.filter((c) => c.ok).length, cases });
  } catch (e) {
    return serverError(e, "dev-test 执行异常");
  } finally {
    try {
      // 所有 TAG 假期（含夹具 + create 产生的临时记录）按 name 前缀硬删
      await prisma.holiday.deleteMany({ where: { name: { startsWith: TAG } } });
      if (campusA) await prisma.campus.delete({ where: { id: campusA.id } }).catch(() => null);
      if (campusB) await prisma.campus.delete({ where: { id: campusB.id } }).catch(() => null);
      if (orgA) await prisma.organization.delete({ where: { id: orgA.id } }).catch(() => null);
      if (orgB) await prisma.organization.delete({ where: { id: orgB.id } }).catch(() => null);
    } catch (cleanupErr) {
      console.error("[dev-test-holiday-crud-org cleanup]", cleanupErr);
    }
  }
}

export const POST = withAuth(handlePost, { permission: "settings:write" });
