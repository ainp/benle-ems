import { prisma } from "@/lib/prisma";
import { hash } from "bcryptjs";

// ========== 用户管理 ==========

export async function queryUsers(params: { campusId?: string; campusIds?: string[]; page: number; pageSize: number }) {
  const { campusId, campusIds, page, pageSize } = params;
  const where: Record<string, unknown> = { deletedAt: null };
  if (campusId) where.campusId = campusId;
  // 校区范围过滤（campus_admin 只看管辖校区的用户）
  if (campusIds) {
    where.userCampuses = { some: { campusId: { in: campusIds } } };
  }
  const skip = (page - 1) * pageSize;

  const [data, total] = await Promise.all([
    prisma.user.findMany({
      where,
      include: {
        campus: { select: { id: true, name: true } },
        userRoles: { include: { role: { select: { id: true, name: true, code: true } } } },
        userCampuses: { include: { campus: { select: { id: true, name: true } } } },
      },
      orderBy: { createdAt: "desc" },
      skip,
      take: pageSize,
    }),
    prisma.user.count({ where }),
  ]);

  return { data, total, page, pageSize };
}

export async function createUser(data: {
  nickname: string;
  username?: string;
  password?: string;
  mobile?: string;
  email?: string;
  campusId?: string;
  roleIds?: string[];
  campusIds?: string[];
}) {
  const { roleIds, campusId, campusIds, password, ...userData } = data;
  // 自动生成用户名（如果未提供）
  const username = userData.username || `user_${Date.now()}`;
  // 密码：使用提供的密码或默认密码
  const passwordHash = await hash(password || "abc123", 12);

  return prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        ...userData,
        username,
        passwordHash,
        status: 1,
        mustChangePassword: true,
        ...(campusId ? { campus: { connect: { id: campusId } } } : {}),
      },
    });
    // 写入角色关联
    if (roleIds && roleIds.length > 0) {
      await tx.userRole.createMany({
        data: roleIds.map((roleId) => ({ userId: user.id, roleId })),
      });
    }
    // 写入多校区关联
    if (campusIds && campusIds.length > 0) {
      await tx.userCampus.createMany({
        data: campusIds.map((cId) => ({ userId: user.id, campusId: cId })),
      });
    }
    return user;
  });
}

export async function updateUser(id: string, data: {
  nickname?: string;
  username?: string;
  mobile?: string;
  email?: string;
  campusId?: string;
  status?: number;
  roleIds?: string[];
  campusIds?: string[];
  password?: string;
}, operatorId?: string) {
  const { roleIds, campusId, campusIds, password, username, ...userData } = data;

  return prisma.$transaction(async (tx) => {
    const updateData: Record<string, unknown> = { ...userData };
    let credentialChanged = false;

    // 检测登录名变更
    if (username !== undefined) {
      const current = await tx.user.findUnique({ where: { id }, select: { username: true } });
      if (current && current.username !== username) {
        updateData.username = username;
        credentialChanged = true;
      }
    }

    // 检测密码变更
    if (password) {
      updateData.passwordHash = await hash(password, 12);
      credentialChanged = true;
    }

    // 凭证变更时自增版本号，强制重新登录
    if (credentialChanged) {
      updateData.credentialVersion = { increment: 1 };
      // 他人重置密码（非 admin 账号）→ 强制首次登录改密
      if (password && operatorId && operatorId !== id) {
        const target = await tx.user.findUnique({ where: { id }, select: { username: true } });
        if (target?.username !== "admin") {
          updateData.mustChangePassword = true;
        }
      }
    }

    if (campusId !== undefined) {
      updateData.campus = { connect: { id: campusId } };
    }

    const user = await tx.user.update({
      where: { id },
      data: updateData,
    });

    // 更新角色关联（先删后建）
    if (roleIds !== undefined) {
      await tx.userRole.deleteMany({ where: { userId: id } });
      if (roleIds.length > 0) {
        await tx.userRole.createMany({
          data: roleIds.map((roleId) => ({ userId: id, roleId })),
        });
      }
    }

    // 更新校区关联（先删后建）
    if (campusIds !== undefined) {
      await tx.userCampus.deleteMany({ where: { userId: id } });
      if (campusIds.length > 0) {
        await tx.userCampus.createMany({
          data: campusIds.map((cId) => ({ userId: id, campusId: cId })),
        });
      }
    }

    return user;
  });
}

/** 软删除用户（设置 deletedAt + 清除关联） */
export async function deleteUser(id: string) {
  return prisma.$transaction(async (tx) => {
    // 清除角色关联
    await tx.userRole.deleteMany({ where: { userId: id } });
    // 清除校区关联
    await tx.userCampus.deleteMany({ where: { userId: id } });
    // 软删除用户
    return tx.user.update({
      where: { id },
      data: { deletedAt: new Date(), status: 0 },
    });
  });
}

// ========== 角色管理 ==========

export async function queryRoles() {
  return prisma.role.findMany({
    orderBy: { sort: "asc" },
  });
}
