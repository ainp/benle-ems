import { prisma } from "@/lib/prisma";
import { runScopedTx } from "@/lib/prisma-rls-context";
import { withOrgScope, assertCampusOrgAccess, type OrgScopeInput } from "@/lib/org-scope";
import type { CreateAdjustInput, ReviewAdjustInput } from "@/schemas/class-hour";
import { checkAndNotifySalesLowBalance, checkAndNotifyParentLowBalance } from "./wechat-notification.service";

/** ClassHourAdjust 无 organizationId 直列 → 走 campus.organizationId 嵌套过滤 */
function adjustOrgWhere(orgScope: OrgScopeInput): Record<string, unknown> {
  if (orgScope.orgScopeAll) return {};
  const orgIds = orgScope.orgIds.length > 0 ? orgScope.orgIds : ["__NO_ORG__"];
  return { campus: { organizationId: { in: orgIds } } };
}

function generateAdjustNo(): string {
  const d = new Date();
  const date = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  return `A${date}${String(Math.floor(Math.random() * 999999)).padStart(6, "0")}`;
}

export async function createAdjust(input: CreateAdjustInput, orgScope: OrgScopeInput) {
  // 入口守卫：被调整的 ClassHour 必须在可见 org（ClassHour 有 organizationId 直列）
  const classHour = await prisma.classHour.findFirst({ where: withOrgScope({ id: input.classHourId }, orgScope) });
  if (!classHour) throw new Error("课时记录不存在");
  // 入口守卫：用户输入的 campusId 必须归属可见 org（防跨 org 落库 denormalized campusId）
  await assertCampusOrgAccess(orgScope, input.campusId);

  if (input.adjustType === "TRANSFER_OUT") {
    if (!input.targetClassHourId) throw new Error("转课需指定目标课时记录");
    // 目标课时同样必须在可见 org，防把本 org 课时转入他人 org
    const target = await prisma.classHour.findFirst({ where: withOrgScope({ id: input.targetClassHourId }, orgScope) });
    if (!target) throw new Error("目标课时记录不存在");

    return runScopedTx(async (tx) => {
      const outNo = generateAdjustNo();
      const inNo = generateAdjustNo();

      const outAdjust = await tx.classHourAdjust.create({
        data: {
          no: outNo,
          studentId: input.studentId,
          classHourId: input.classHourId,
          campusId: input.campusId,
          adjustType: "TRANSFER_OUT",
          operatePeriod: -input.operatePeriod,
          operateTuition: -input.operateTuition,
          status: 1,
          remark: input.remark,
        },
      });

      const inAdjust = await tx.classHourAdjust.create({
        data: {
          no: inNo,
          studentId: input.studentId,
          classHourId: input.targetClassHourId!,
          campusId: input.campusId,
          adjustType: "TRANSFER_IN",
          operatePeriod: input.operatePeriod,
          operateTuition: input.operateTuition,
          status: 1,
          pairedAdjustId: outAdjust.id,
          remark: input.remark,
        },
      });

      await tx.classHourAdjust.update({
        where: { id: outAdjust.id },
        data: { pairedAdjustId: inAdjust.id },
      });

      return { out: outAdjust, in: inAdjust };
    });
  }

  const delta = input.adjustType === "DEDUCT" ? -input.operatePeriod : input.operatePeriod;
  const tDelta = input.adjustType === "DEDUCT" ? -input.operateTuition : input.operateTuition;

  return prisma.classHourAdjust.create({
    data: {
      no: generateAdjustNo(),
      studentId: input.studentId,
      classHourId: input.classHourId,
      campusId: input.campusId,
      adjustType: input.adjustType,
      operatePeriod: delta,
      operateTuition: tDelta,
      status: 1,
      remark: input.remark,
    },
  });
}

export async function reviewAdjust(adjustId: string, input: ReviewAdjustInput, checkerId: string, orgScope: OrgScopeInput) {
  // 入口守卫：调整记录必须在可见 org（campus 嵌套）——防跨 org 审批扣减他人 ClassHour
  const adjust = await prisma.classHourAdjust.findFirst({ where: { id: adjustId, ...adjustOrgWhere(orgScope) } });
  if (!adjust) throw new Error("调整记录不存在");
  if (adjust.status !== 1) throw new Error("该调整已审核");

  const notifyClassHourIds: string[] = [];
  const result = await runScopedTx(async (tx) => {
    await tx.classHourAdjust.update({
      where: { id: adjustId },
      data: {
        status: input.status,
        checkerId,
        checkTime: new Date(),
        checkComment: input.checkComment,
      },
    });

    if (input.status === 3) return { approved: false };
    if (!adjust.classHourId) throw new Error("课时记录 ID 缺失");
    // 纵深防御：实际被扣减的 ClassHour 必须在可见 org（直列）——堵跨 org 脏数据（adjust.campus 在 scope 但 classHour 跨 org）经审批扣减他人课时
    const classHour = await tx.classHour.findFirst({ where: withOrgScope({ id: adjust.classHourId }, orgScope) });
    if (!classHour) throw new Error("课时记录不存在");

    const newRemains = classHour.periodRemains + adjust.operatePeriod;
    const newTuitionRemains = classHour.tuitionRemains + adjust.operateTuition;

    if (newRemains < 0) throw new Error("课时余额不足");
    await tx.classHour.update({
      where: { id: adjust.classHourId },
      data: {
        periodRemains: newRemains,
        tuitionRemains: Math.max(0, newTuitionRemains),
      },
    });

    const entryTypeMap: Record<string, string> = {
      ADD: "ADJUST_ADD",
      DEDUCT: "ADJUST_DEDUCT",
      TRANSFER_OUT: "TRANSFER_OUT",
      TRANSFER_IN: "TRANSFER_IN",
    };

    await tx.classHourLedger.create({
      data: {
        classHourId: adjust.classHourId,
        entryType: entryTypeMap[adjust.adjustType] as "ADJUST_ADD" | "ADJUST_DEDUCT" | "TRANSFER_OUT" | "TRANSFER_IN",
        delta: adjust.operatePeriod,
        balanceAfter: newRemains,
        sourceType: "adjust",
        sourceId: adjust.id,
        description: `课时调整（${adjust.adjustType}）${adjust.operatePeriod > 0 ? "+" : ""}${adjust.operatePeriod}课时`,
        operatorId: checkerId,
      },
    });

    if (adjust.pairedAdjustId) {
      const paired = await tx.classHourAdjust.findUnique({ where: { id: adjust.pairedAdjustId } });
      if (paired && paired.status === 1 && paired.classHourId) {
        await tx.classHourAdjust.update({
          where: { id: paired.id },
          data: {
            status: input.status,
            checkerId,
            checkTime: new Date(),
            checkComment: input.checkComment,
          },
        });

        // 纵深防御：配对（转课对端）ClassHour 也必须在可见 org，跨 org 则跳过其写入（不扣他人课时）
        const pairedCH = await tx.classHour.findFirst({ where: withOrgScope({ id: paired.classHourId }, orgScope) });
        if (pairedCH) {
          const pNewRemains = pairedCH.periodRemains + paired.operatePeriod;
          const pNewTuition = pairedCH.tuitionRemains + paired.operateTuition;

          await tx.classHour.update({
            where: { id: paired.classHourId },
            data: {
              periodRemains: Math.max(0, pNewRemains),
              tuitionRemains: Math.max(0, pNewTuition),
            },
          });

          await tx.classHourLedger.create({
            data: {
              classHourId: paired.classHourId,
              entryType: entryTypeMap[paired.adjustType] as "TRANSFER_OUT" | "TRANSFER_IN",
              delta: paired.operatePeriod,
              balanceAfter: Math.max(0, pNewRemains),
              sourceType: "adjust",
              sourceId: paired.id,
              description: `课时调整（${paired.adjustType}）${paired.operatePeriod > 0 ? "+" : ""}${paired.operatePeriod}课时`,
              operatorId: checkerId,
            },
          });
        }
      }
    }

    // 收集待通知 classHourId（DEDUCT/TRANSFER_OUT 减少了课时），事务提交后体外发送
    if (adjust.classHourId && adjust.operatePeriod < 0) {
      notifyClassHourIds.push(adjust.classHourId);
    }
    // 配对记录（TRANSFER_OUT 的对端 TRANSFER_IN 不检查，因为是增加课时；但 TRANSFER_OUT 本身减少了课时需检查）
    if (adjust.pairedAdjustId) {
      const pairedAdj = await tx.classHourAdjust.findUnique({ where: { id: adjust.pairedAdjustId } });
      if (pairedAdj?.classHourId && pairedAdj.operatePeriod < 0) {
        notifyClassHourIds.push(pairedAdj.classHourId);
      }
    }

    return { approved: true };
  });

  // 事务提交后再检查 Sales + Parent 余额通知（fire-and-forget；helper 用全局 prisma，须在 runScopedTx 体外执行）
  for (const id of notifyClassHourIds) {
    void checkAndNotifySalesLowBalance(id);
    void checkAndNotifyParentLowBalance(id);
  }
  return result;
}
