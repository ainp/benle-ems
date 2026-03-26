/**
 * 微信模板消息推送服务
 * 审批通知（给审批人） + 审批结果通知（给销售）
 */

import { prisma } from "@/lib/prisma";
import { sendTemplateMessage, sendSubscribeMessage } from "@/lib/wechat";
import type { Prisma } from "@prisma/client";

// ========== 审批通知（给审批人） ==========

/** 订单创建后通知审批人（异步执行，不阻塞主流程） */
export async function sendApprovalNotification(
  orderId: string,
  approverUserId: string
): Promise<void> {
  try {
    // 查审批人微信 OpenID
    const approver = await prisma.user.findUnique({
      where: { id: approverUserId },
      select: { wechatMpOpenId: true },
    });

    if (!approver?.wechatMpOpenId) {
      console.log(`[审批通知] 审批人 ${approverUserId} 未绑定微信，跳过推送`);
      return;
    }

    // 查订单详情（用于构建消息内容）
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: {
        student: { select: { name: true } },
        campus: { select: { name: true } },
        seller: { select: { nickname: true } },
        orderDiscounts: {
          include: {
            discountPolicy: { select: { name: true, type: true, value: true } },
          },
        },
      },
    });

    if (!order) {
      console.error(`[审批通知] 订单 ${orderId} 不存在`);
      return;
    }

    // 构建优惠政策描述
    const policyDesc = order.orderDiscounts
      .map((od) => {
        const p = od.discountPolicy;
        const amount = (od.discountAmount / 100).toFixed(2);
        return `${p.name}（减免¥${amount}）`;
      })
      .join("、");

    const templateId = process.env.WECHAT_APPROVAL_TEMPLATE_ID;
    if (!templateId) {
      console.warn("[审批通知] 缺少 WECHAT_APPROVAL_TEMPLATE_ID 配置，跳过推送");
      return;
    }

    const miniAppId = process.env.WECHAT_MINI_APP_ID;
    const now = new Date();
    const timeStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    // 新版订阅消息格式：thing1=学员, amount2=订单金额, thing3=收费项目, time4=申请时间, thing5=所属门店
    const data = {
      thing1: { value: order.student?.name ?? "未知" },                // 学员
      amount2: { value: `${(order.payPrice / 100).toFixed(2)}` },      // 订单金额（纯数字）
      thing3: { value: policyDesc || "无" },                           // 收费项目（优惠政策）
      time4: { value: timeStr },                                       // 申请时间
      thing5: { value: `${order.campus?.name ?? "未知"} ${order.seller?.nickname ?? ""}`.trim() }, // 所属门店+销售
    };

    // 记录通知日志
    const notification = await prisma.wechatNotification.create({
      data: {
        userId: approverUserId,
        type: "approval_pending",
        templateId,
        openId: approver.wechatMpOpenId,
        content: { touser: approver.wechatMpOpenId, template_id: templateId, data } as unknown as Prisma.InputJsonValue,
        status: 0,
        relatedId: orderId,
      },
    });

    // 发送模板消息，附带小程序跳转（点击通知直接进入审批详情）
    const miniprogram = miniAppId
      ? { appid: miniAppId, pagepath: `pages/approval/detail?orderId=${orderId}` }
      : undefined;
    let result = await sendTemplateMessage(
      approver.wechatMpOpenId,
      templateId,
      data,
      miniprogram
    );

    // 如果带 miniprogram 发送失败（40013=appid无效/未关联），去掉后重试
    if (result.errcode !== 0 && miniprogram) {
      console.log(`[审批通知] 带小程序跳转发送失败(${result.errcode})，去掉 miniprogram 重试`);
      result = await sendTemplateMessage(
        approver.wechatMpOpenId,
        templateId,
        data
      );
    }

    // 更新发送状态
    await prisma.wechatNotification.update({
      where: { id: notification.id },
      data: {
        status: result.errcode === 0 ? 1 : 2,
        wechatMsgId: result.msgid ? String(result.msgid) : null,
        errorMsg: result.errcode !== 0 ? `${result.errcode}: ${result.errmsg}` : null,
      },
    });
  } catch (err) {
    console.error("[审批通知] 推送失败:", err);
  }
}

// ========== 审批结果通知（给销售） ==========

/** 审批完成后通知下单销售 */
export async function sendApprovalResultNotification(
  orderId: string,
  result: "approved" | "rejected"
): Promise<void> {
  try {
    // 查订单信息
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: {
        student: { select: { name: true } },
        seller: { select: { id: true, wechatMpOpenId: true } },
        approval: {
          select: {
            approverUser: { select: { nickname: true } },
            approverComment: true,
          },
        },
      },
    });

    if (!order?.seller?.wechatMpOpenId) {
      console.log(`[审批结果通知] 销售未绑定微信或订单不存在，跳过推送`);
      return;
    }

    const templateId = process.env.WECHAT_APPROVAL_RESULT_TEMPLATE_ID;
    if (!templateId) {
      console.warn("[审批结果通知] 缺少 WECHAT_APPROVAL_RESULT_TEMPLATE_ID 配置，跳过推送");
      return;
    }

    const approval = order.approval;
    // 常量关键词必须与模板枚举值完全一致：审核通过 / 审核不通过
    const statusText = result === "approved" ? "审核通过" : "审核不通过";
    const now = new Date();
    const timeStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

    // 新版订阅消息格式：thing1=学生姓名, const2=审核结果, time3=审核时间, thing4=申请人
    const data = {
      thing1: { value: order.student?.name ?? "未知" },             // 学生姓名
      const2: { value: statusText },                                // 审核结果（常量：审核通过/审核不通过）
      time3: { value: timeStr },                                    // 审核时间
      thing4: { value: approval?.approverUser?.nickname ?? "系统" }, // 申请人（审批人）
    };

    // 记录通知日志
    const notification = await prisma.wechatNotification.create({
      data: {
        userId: order.seller.id,
        type: "approval_result",
        templateId,
        openId: order.seller.wechatMpOpenId,
        content: { touser: order.seller.wechatMpOpenId, template_id: templateId, data } as unknown as Prisma.InputJsonValue,
        status: 0,
        relatedId: orderId,
      },
    });

    // 先尝试旧版模板消息 API，若失败再尝试新版订阅通知 API
    let sendResult = await sendTemplateMessage(
      order.seller.wechatMpOpenId,
      templateId,
      data
    );
    if (sendResult.errcode !== 0) {
      console.log(`[审批结果通知] 旧版API失败(${sendResult.errcode})，尝试新版订阅通知API...`);
      sendResult = await sendSubscribeMessage(
        order.seller.wechatMpOpenId,
        templateId,
        data
      );
    }

    // 更新发送状态
    await prisma.wechatNotification.update({
      where: { id: notification.id },
      data: {
        status: sendResult.errcode === 0 ? 1 : 2,
        wechatMsgId: sendResult.msgid ? String(sendResult.msgid) : null,
        errorMsg: sendResult.errcode !== 0 ? `${sendResult.errcode}: ${sendResult.errmsg}` : null,
      },
    });
  } catch (err) {
    console.error("[审批结果通知] 推送失败:", err);
  }
}
