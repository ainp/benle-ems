/**
 * 微信扫码绑定/解绑服务
 * 处理服务号带参二维码扫码事件，将微信 OpenID/UnionID 绑定到系统用户
 */

import { prisma } from "@/lib/prisma";
import { createTempQrCode, getQrCodeUrl } from "@/lib/wechat";

// ========== 生成绑定二维码 ==========

interface BindQrCodeResult {
  qrcodeUrl: string;
  sceneStr: string;
  expireSeconds: number;
}

/** 为指定用户生成带参绑定二维码（管理员绑定） */
export async function generateBindQrCode(userId: string): Promise<BindQrCodeResult> {
  const ts = Math.floor(Date.now() / 1000);
  const sceneStr = `bind:${userId}:${ts}`;

  const result = await createTempQrCode(sceneStr);

  return {
    qrcodeUrl: getQrCodeUrl(result.ticket),
    sceneStr,
    expireSeconds: result.expire_seconds,
  };
}

/** 为家长生成带参绑定二维码（家长绑定服务号接收通知） */
export async function generateParentBindQrCode(memberUserId: string): Promise<BindQrCodeResult> {
  const ts = Math.floor(Date.now() / 1000);
  const sceneStr = `parent_bind:${memberUserId}:${ts}`;

  const result = await createTempQrCode(sceneStr);

  return {
    qrcodeUrl: getQrCodeUrl(result.ticket),
    sceneStr,
    expireSeconds: result.expire_seconds,
  };
}

// ========== 处理扫码绑定 ==========

interface ScanBindResult {
  success: boolean;
  userId?: string;
  message: string;
}

/** 处理扫码绑定事件（新关注或已关注用户扫码） */
export async function handleScanBind(
  eventKey: string,
  openId: string,
  unionId?: string
): Promise<ScanBindResult> {
  // 解析 eventKey，去除 "qrscene_" 前缀
  const key = eventKey.replace(/^qrscene_/, "");
  const parts = key.split(":");

  // 家长绑定：parent_bind:{memberUserId}:{ts}
  if (parts[0] === "parent_bind" && parts[1]) {
    return handleParentBind(parts[1], openId);
  }

  // 管理员绑定：bind:{userId}:{ts}
  if (parts[0] !== "bind" || !parts[1]) {
    return { success: false, message: "无效的绑定参数" };
  }

  const userId = parts[1];

  // 检查用户是否存在
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, wechatMpOpenId: true },
  });

  if (!user) {
    return { success: false, message: "用户不存在" };
  }

  // 执行绑定（同一微信可绑定多个用户，如一人兼任管理员+课程顾问）
  await prisma.user.update({
    where: { id: userId },
    data: {
      wechatMpOpenId: openId,
      ...(unionId ? { wechatUnionId: unionId } : {}),
    },
  });

  return { success: true, userId, message: "绑定成功" };
}

/** 处理家长扫码绑定（支持同一微信绑定多个孩子） */
async function handleParentBind(
  memberUserId: string,
  openId: string
): Promise<ScanBindResult> {
  const member = await prisma.memberUser.findUnique({
    where: { id: memberUserId },
    select: { id: true, wechatMpOpenId: true },
  });

  if (!member) {
    return { success: false, message: "家长账号不存在" };
  }

  // 检查该 openId 是否已被其他 MemberUser 绑定
  const existingBind = await prisma.memberUser.findUnique({
    where: { wechatMpOpenId: openId },
    select: { id: true },
  });

  if (existingBind && existingBind.id !== memberUserId) {
    // 同一个家长微信绑定第二个孩子：把当前孩子的 memberUserId 改为已绑定的 MemberUser
    // 找到当前 memberUserId 关联的学生，改为指向已有的 MemberUser
    await prisma.student.updateMany({
      where: { memberUserId },
      data: { memberUserId: existingBind.id },
    });
    // 删除多余的空 MemberUser（没有学生关联了）
    const remaining = await prisma.student.count({ where: { memberUserId } });
    if (remaining === 0) {
      await prisma.memberUser.delete({ where: { id: memberUserId } }).catch(() => {});
    }
    return { success: true, userId: existingBind.id, message: "家长绑定成功" };
  }

  // 首次绑定：直接更新 openId
  await prisma.memberUser.update({
    where: { id: memberUserId },
    data: { wechatMpOpenId: openId },
  });

  return { success: true, userId: memberUserId, message: "家长绑定成功" };
}

// ========== 取消关注清除绑定 ==========

/** 取消关注服务号时清除 wechatMpOpenId（同时检查管理员和家长两张表） */
export async function handleUnsubscribe(openId: string): Promise<void> {
  // 清除所有绑定该 openId 的管理员（同一微信可能绑定多个用户）
  await prisma.user.updateMany({
    where: { wechatMpOpenId: openId },
    data: { wechatMpOpenId: null },
  });

  // 清除家长绑定
  const member = await prisma.memberUser.findUnique({
    where: { wechatMpOpenId: openId },
    select: { id: true },
  });
  if (member) {
    await prisma.memberUser.update({
      where: { id: member.id },
      data: { wechatMpOpenId: null },
    });
  }
}

// ========== 解绑微信 ==========

/** 管理端手动解绑微信（清除全部3个字段） */
export async function unbindWechat(userId: string): Promise<void> {
  await prisma.user.update({
    where: { id: userId },
    data: {
      wechatUnionId: null,
      wechatMpOpenId: null,
      wechatMiniOpenId: null,
    },
  });
}

/** 家长解绑微信（清除 MemberUser.wechatMpOpenId） */
export async function unbindParentWechat(memberUserId: string): Promise<void> {
  await prisma.memberUser.update({
    where: { id: memberUserId },
    data: { wechatMpOpenId: null },
  });
}

// ========== 查询绑定状态 ==========

interface BindStatus {
  bound: boolean;
  hasMpBind: boolean;
  hasMiniBind: boolean;
}

/** 查询用户微信绑定状态 */
export async function getBindStatus(userId: string): Promise<BindStatus> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      wechatUnionId: true,
      wechatMpOpenId: true,
      wechatMiniOpenId: true,
    },
  });

  return {
    bound: !!(user?.wechatMpOpenId || user?.wechatMiniOpenId),
    hasMpBind: !!user?.wechatMpOpenId,
    hasMiniBind: !!user?.wechatMiniOpenId,
  };
}
