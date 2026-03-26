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

/** 为指定用户生成带参绑定二维码 */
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
  // 解析 eventKey: "bind:{userId}:{ts}" 或 "qrscene_bind:{userId}:{ts}"
  const key = eventKey.replace(/^qrscene_/, "");
  const parts = key.split(":");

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

  // 检查该 openId 是否已被其他用户绑定
  const existingBind = await prisma.user.findUnique({
    where: { wechatMpOpenId: openId },
    select: { id: true },
  });

  if (existingBind && existingBind.id !== userId) {
    return { success: false, message: "该微信已绑定其他账号" };
  }

  // 执行绑定
  await prisma.user.update({
    where: { id: userId },
    data: {
      wechatMpOpenId: openId,
      ...(unionId ? { wechatUnionId: unionId } : {}),
    },
  });

  return { success: true, userId, message: "绑定成功" };
}

// ========== 取消关注清除绑定 ==========

/** 用户取消关注服务号时清除 wechatMpOpenId（保留 unionId 和 miniOpenId） */
export async function handleUnsubscribe(openId: string): Promise<void> {
  const user = await prisma.user.findUnique({
    where: { wechatMpOpenId: openId },
    select: { id: true },
  });

  if (user) {
    await prisma.user.update({
      where: { id: user.id },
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
