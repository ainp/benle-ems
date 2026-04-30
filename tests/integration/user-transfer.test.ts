/**
 * 用户停用 + 转岗：核心路径 + 错误路径覆盖
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import { hash } from "bcryptjs";
import { scanUserActiveDependencies } from "@/services/user-dependencies.service";
import { executeTransfer } from "@/services/user-transfer.service";

const TAG = `int_ut_${Date.now().toString(36)}`;
let salesA: string; // 离职者
let salesB: string; // 接收人
let salesC: string; // 备用接收人（per_type 用）
let teacherX: string; // 跨角色（不应作为销售接收人）
let adminId: string; // 操作人
let campusId: string;
let salesRoleId: string;
let teacherRoleId: string;

beforeAll(async () => {
  const camp = await prisma.campus.findFirst({ select: { id: true } });
  if (!camp) throw new Error("无 campus，请先 seed");
  campusId = camp.id;

  const sr = await prisma.role.findUnique({ where: { code: "sales" } });
  const tr = await prisma.role.findUnique({ where: { code: "teacher" } });
  if (!sr || !tr) throw new Error("缺 sales/teacher 角色");
  salesRoleId = sr.id;
  teacherRoleId = tr.id;

  const adminUser = await prisma.user.findFirst({ where: { username: "admin", deletedAt: null } });
  if (!adminUser) throw new Error("无 admin 用户");
  adminId = adminUser.id;

  const passwordHash = await hash("test_pass_123", 10);

  const create = async (suffix: string, roleId: string) => {
    const u = await prisma.user.create({
      data: {
        username: `${TAG}_${suffix}`,
        nickname: `[${TAG}] ${suffix}`,
        passwordHash,
        campusId,
        userRoles: { create: { roleId } },
        userCampuses: { create: { campusId } },
      },
    });
    return u.id;
  };

  salesA = await create("sales_a", salesRoleId);
  salesB = await create("sales_b", salesRoleId);
  salesC = await create("sales_c", salesRoleId);
  teacherX = await create("teacher_x", teacherRoleId);
});

afterAll(async () => {
  // 清理测试数据（顺序：先删依赖记录，再删用户）
  await prisma.userTransfer.deleteMany({ where: { fromUserId: { in: [salesA, salesB, salesC, teacherX] } } });
  await prisma.lead.deleteMany({ where: { OR: [
    { salesUserId: { in: [salesA, salesB, salesC] } },
    { telemarketingUserId: { in: [salesA, salesB, salesC] } },
  ]}});
  await prisma.userRole.deleteMany({ where: { userId: { in: [salesA, salesB, salesC, teacherX] } } });
  await prisma.userCampus.deleteMany({ where: { userId: { in: [salesA, salesB, salesC, teacherX] } } });
  await prisma.user.deleteMany({ where: { id: { in: [salesA, salesB, salesC, teacherX] } } });
});

// 每次创建独立 student（Lead.studentId 是 UNIQUE）
let __attachIdx = 0;
async function attachLeadToUser(userId: string): Promise<{ leadId: string; studentId: string }> {
  __attachIdx += 1;
  const stu = await prisma.student.create({
    data: {
      name: `[${TAG}] s${__attachIdx}`,
      gender: 1,
      mobile: `13${Date.now().toString().slice(-9)}${__attachIdx}`.slice(0, 11),
      campusId,
    },
  });
  const lead = await prisma.lead.create({
    data: { studentId: stu.id, campusId, salesUserId: userId },
  });
  return { leadId: lead.id, studentId: stu.id };
}

async function detachLead(d: { leadId: string; studentId: string }) {
  await prisma.lead.delete({ where: { id: d.leadId } });
  await prisma.student.delete({ where: { id: d.studentId } });
}

describe("scanUserActiveDependencies", () => {
  it("无依赖 → 全 0", async () => {
    const counts = await scanUserActiveDependencies(salesB);
    expect(counts.total).toBe(0);
  });

  it("挂一条 lead → leadsAsSales>=1, total>=1", async () => {
    const ld = await attachLeadToUser(salesA);
    const counts = await scanUserActiveDependencies(salesA);
    expect(counts.leadsAsSales).toBeGreaterThanOrEqual(1);
    expect(counts.total).toBeGreaterThanOrEqual(1);
    await detachLead(ld);
  });
});

describe("executeTransfer - happy path", () => {
  it("single 模式：所有 lead 转给 salesB，并停用 salesA", async () => {
    const ld = await attachLeadToUser(salesA);
    const leadId = ld.leadId;

    const r = await executeTransfer(salesA, { action: "offboard", mode: "single", toUserId: salesB }, adminId);
    expect(r.totalAffected).toBeGreaterThanOrEqual(1);
    expect(r.details.leadsAsSales?.toUserId).toBe(salesB);
    expect(r.primarySuccessorId).toBe(salesB);

    // 校验 lead 已转移
    const lead = await prisma.lead.findUnique({ where: { id: leadId } });
    expect(lead?.salesUserId).toBe(salesB);

    // 校验原用户已停用 + 软删 + 写接班人
    const a = await prisma.user.findUnique({ where: { id: salesA } });
    expect(a?.status).toBe(0);
    expect(a?.deletedAt).not.toBeNull();
    expect(a?.successorUserId).toBe(salesB);

    // 校验转岗日志
    const log = await prisma.userTransfer.findFirst({ where: { fromUserId: salesA } });
    expect(log).not.toBeNull();
    expect(log?.mode).toBe("single");
    expect(log?.totalAffected).toBeGreaterThanOrEqual(1);

    // 后续测试用 salesC 替代 salesA 的角色
    await detachLead(ld);
  });
});

describe("executeTransfer - error paths", () => {
  it("disable_only 但有依赖 → 抛错", async () => {
    const ld = await attachLeadToUser(salesC);
    const leadId = ld.leadId;
    await expect(
      executeTransfer(salesC, { action: "offboard", mode: "disable_only" }, adminId),
    ).rejects.toThrow(/未完成业务/);
    await detachLead(ld);
  });

  it("single 模式不传 toUserId 但有依赖 → 抛错", async () => {
    const ld = await attachLeadToUser(salesC);
    const leadId = ld.leadId;
    await expect(
      executeTransfer(salesC, { action: "offboard", mode: "single" }, adminId),
    ).rejects.toThrow(/必须指定/);
    await detachLead(ld);
  });

  it("接收人不存在 → 抛错", async () => {
    const ld = await attachLeadToUser(salesC);
    const leadId = ld.leadId;
    await expect(
      executeTransfer(salesC, { action: "offboard", mode: "single", toUserId: "non-existent-id" }, adminId),
    ).rejects.toThrow(/接收人/);
    await detachLead(ld);
  });

  it("接收人是自己 → 抛错", async () => {
    const ld = await attachLeadToUser(salesC);
    const leadId = ld.leadId;
    await expect(
      executeTransfer(salesC, { action: "offboard", mode: "single", toUserId: salesC }, adminId),
    ).rejects.toThrow(/不能是自己/);
    await detachLead(ld);
  });
});

describe("executeTransfer - reassign 链路（仅业务转移，用户保持启用）", () => {
  it("reassign 后用户保持启用 + 微信保留 + successor 不写", async () => {
    // 用 teacher 角色用户做转岗源；接收人也是 teacher 角色（同 P2.B2 校验）
    const teacherY = await prisma.user.create({
      data: {
        username: `${TAG}_teacher_y`,
        nickname: `[${TAG}] teacher_y`,
        passwordHash: await hash("p", 10),
        campusId,
        userRoles: { create: { roleId: teacherRoleId } },
        userCampuses: { create: { campusId } },
        wechatMpOpenId: "fake_op_y",
      },
    });
    const teacherZ = await prisma.user.create({
      data: {
        username: `${TAG}_teacher_z`,
        nickname: `[${TAG}] teacher_z`,
        passwordHash: await hash("p", 10),
        campusId,
        userRoles: { create: { roleId: teacherRoleId } },
        userCampuses: { create: { campusId } },
      },
    });

    // 给 Y 创建一个未来排课
    const cls = await prisma.class.findFirst({ where: { campusId, deletedAt: null }, select: { id: true } });
    if (!cls) {
      // 跳过：没有 class 数据，无法构造 schedule 测试
      await prisma.userRole.deleteMany({ where: { userId: { in: [teacherY.id, teacherZ.id] } } });
      await prisma.userCampus.deleteMany({ where: { userId: { in: [teacherY.id, teacherZ.id] } } });
      await prisma.user.deleteMany({ where: { id: { in: [teacherY.id, teacherZ.id] } } });
      return;
    }
    const sched = await prisma.schedule.create({
      data: {
        no: `SCH_${TAG}_${Date.now()}`,
        classId: cls.id,
        campusId,
        scheduleDate: new Date("2099-12-31"),
        startTime: "10:00",
        endTime: "11:00",
        teacherId: teacherY.id,
        status: 0,
      },
    });

    const r = await executeTransfer(
      teacherY.id,
      { action: "reassign", mode: "single", toUserId: teacherZ.id },
      adminId,
    );
    expect(r.totalAffected).toBeGreaterThanOrEqual(1);
    expect(r.primarySuccessorId).toBeNull(); // reassign 不写主接班人

    const y = await prisma.user.findUnique({ where: { id: teacherY.id } });
    expect(y?.status).toBe(1); // 保持启用
    expect(y?.deletedAt).toBeNull();
    expect(y?.wechatMpOpenId).toBe("fake_op_y"); // 微信保留
    expect(y?.successorUserId).toBeNull();

    const log = await prisma.userTransfer.findFirst({
      where: { fromUserId: teacherY.id },
      orderBy: { createdAt: "desc" },
    });
    expect(log?.action).toBe("reassign");

    // 清理
    await prisma.schedule.delete({ where: { id: sched.id } });
    await prisma.userTransfer.deleteMany({ where: { fromUserId: { in: [teacherY.id, teacherZ.id] } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: [teacherY.id, teacherZ.id] } } });
    await prisma.userCampus.deleteMany({ where: { userId: { in: [teacherY.id, teacherZ.id] } } });
    await prisma.user.deleteMany({ where: { id: { in: [teacherY.id, teacherZ.id] } } });
  });

  it("reassign 接收人角色不匹配 → 抛错", async () => {
    const ld = await attachLeadToUser(salesB);
    // 用 teacherX（teacher 角色）作为销售线索的接收人 → 应被拒
    await expect(
      executeTransfer(salesB, { action: "reassign", mode: "single", toUserId: teacherX }, adminId),
    ).rejects.toThrow(/角色不匹配/);
    await detachLead(ld);
  });
});

describe("executeTransfer - disable_only 无依赖", () => {
  it("无依赖直接停用 → 不写接班人", async () => {
    const counts = await scanUserActiveDependencies(salesC);
    expect(counts.total).toBe(0);

    const r = await executeTransfer(salesC, { action: "offboard", mode: "disable_only" }, adminId);
    expect(r.totalAffected).toBe(0);
    expect(r.primarySuccessorId).toBeNull();

    const c = await prisma.user.findUnique({ where: { id: salesC } });
    expect(c?.status).toBe(0);
    expect(c?.deletedAt).not.toBeNull();
    expect(c?.successorUserId).toBeNull();
  });
});
