/**
 * 微信模板消息推送服务
 * 审批通知（给审批人） + 审批结果通知（给销售） + 家长通知（考勤/补课/余额）
 */

import { prisma } from "@/lib/prisma";
import { sendTemplateMessage, sendSubscribeMessage } from "@/lib/wechat";
import type { Prisma } from "@prisma/client";
import { getBalanceBuckets, type BalanceBucket } from "./class-hour-balance.service";
import { resolveRootCategoryId, toAccountType } from "@/lib/account-type";
import { startOfTodayShanghai } from "@/lib/date-utils";

// 考勤状态文本映射
const ATTENDANCE_LABEL: Record<number, string> = {
  1: "到课", 2: "迟到", 3: "请假", 4: "缺课",
};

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

// ========== 家长通知：考勤结果 ==========

/** 考勤完成后批量通知家长（异步，不阻塞主流程） */
export async function sendAttendanceNotifications(
  scheduleId: string,
  results: { studentId: string; status: number; deducted: number; isRemedial?: boolean }[]
): Promise<void> {
  try {
    const templateId = process.env.WECHAT_ATTENDANCE_TEMPLATE_ID;
    if (!templateId) {
      console.log("[考勤通知] 缺少 WECHAT_ATTENDANCE_TEMPLATE_ID 配置，跳过推送");
      return;
    }

    // 查排课信息（课程名、上课时间）
    const schedule = await prisma.schedule.findUnique({
      where: { id: scheduleId },
      include: {
        class: { include: { course: { select: { name: true } } } },
      },
    });
    if (!schedule) return;

    // 现行体系班级 courseId=null,按账户键(品类+账户)查余额;历史按 courseId。
    const clsAccountType = toAccountType(schedule.class.accountType);
    const clsRootCat = clsAccountType ? await resolveRootCategoryId(schedule.class.categoryId, prisma) : null;

    const courseName = schedule.class.course?.name || schedule.class.name;
    // 微信 time 类型要求格式如 "2026-04-07 09:00"，不支持时间范围
    const d = new Date(schedule.scheduleDate);
    const dateStr = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
    const classTime = `${dateStr} ${schedule.startTime}`;

    // 批量查所有学生信息（家长 openId + 手机号，避免 N+1）
    const studentIds = results.map((r) => r.studentId);
    const students = await prisma.student.findMany({
      where: { id: { in: studentIds } },
      select: {
        id: true,
        name: true,
        mobile: true,
        memberUser: { select: { id: true, wechatMpOpenId: true } },
      },
    });

    const studentMap = new Map(students.map((s) => [s.id, s]));

    // 查每个学生的课时余额：总余额（消息显示）+ 分桶（低课时触发判定）
    // 现行体系按 (rootCategoryId, accountType) 账户池；历史按 (courseId, sku.seasonality)。
    const bucketMap = new Map<string, BalanceBucket[]>();
    const balanceMap = new Map<string, number>();
    for (const sid of studentIds) {
      const buckets = await getBalanceBuckets(prisma, sid, {
        courseId: schedule.class.courseId,
        accountType: clsAccountType,
        rootCategoryId: clsRootCat,
      });
      bucketMap.set(sid, buckets);
      balanceMap.set(sid, buckets.reduce((s, b) => s + b.totalRemains, 0));
    }

    const threshold = parseInt(process.env.CLASS_HOUR_LOW_THRESHOLD || "4", 10);

    // 逐个学生发送通知（补课学生跳过，由补课完成通知覆盖）
    for (const result of results) {
      try {
        if (result.isRemedial) continue;
        const student = studentMap.get(result.studentId);
        if (!student?.memberUser?.wechatMpOpenId) continue;

        const openId = student.memberUser.wechatMpOpenId;
        const memberId = student.memberUser.id;
        const statusText = ATTENDANCE_LABEL[result.status] || "未知";
        const balance = balanceMap.get(result.studentId) || 0;

        // 模板字段：thing2=学生姓名, const8=考勤状态, thing13=课程名称, time12=上课时间, number7=剩余课时
        const data = {
          thing2: { value: student.name },
          const8: { value: statusText },
          thing13: { value: courseName.slice(0, 20) },
          time12: { value: classTime },
          number7: { value: String(balance) },
        };

        // 记录通知日志
        const notification = await prisma.wechatNotification.create({
          data: {
            memberUserId: memberId,
            type: "attendance_result",
            templateId,
            openId,
            content: { touser: openId, template_id: templateId, data } as unknown as Prisma.InputJsonValue,
            status: 0,
            relatedId: scheduleId,
          },
        });

        const sendResult = await sendTemplateMessage(openId, templateId, data);

        await prisma.wechatNotification.update({
          where: { id: notification.id },
          data: {
            status: sendResult.errcode === 0 ? 1 : 2,
            wechatMsgId: sendResult.msgid ? String(sendResult.msgid) : null,
            errorMsg: sendResult.errcode !== 0 ? `${sendResult.errcode}: ${sendResult.errmsg}` : null,
          },
        });

        // 课时余额不足提醒（家长）—— 分桶判定，任一桶 ≤ 阈值都触发对应桶提醒
        if (result.deducted > 0) {
          for (const bucket of bucketMap.get(result.studentId) ?? []) {
            if (bucket.totalRemains <= 0) continue;
            if (bucket.totalRemains > threshold) continue;
            void sendLowBalanceNotification({
              studentId: result.studentId,
              studentName: student.name,
              courseName,
              remainingHours: bucket.totalRemains,
              memberUserId: memberId,
              openId,
              bucketKey: bucket.key,
              bucketLabel: bucket.label,
            });
          }
        }

      } catch (err) {
        console.error(`[考勤通知] 学生 ${result.studentId} 推送失败:`, err);
      }
    }

    // Sales 课程顾问低余额通知（独立于家长通知，所有扣了课时的学生都检查；按形态分桶任一桶 ≤ 阈值触发）
    const salesThreshold = parseInt(process.env.SALES_LOW_BALANCE_THRESHOLD || "24", 10);
    // 预拉 Lead 字典：每学生一次 findFirst 改成一次 findMany，避免循环 N+1
    const leadsForSales = await prisma.lead.findMany({
      where: { studentId: { in: studentIds } },
      include: { salesUser: { select: { id: true, wechatMpOpenId: true } } },
      orderBy: { createdAt: "desc" },
    });
    const leadByStudent = new Map<string, (typeof leadsForSales)[number]>();
    for (const l of leadsForSales) if (!leadByStudent.has(l.studentId)) leadByStudent.set(l.studentId, l);

    for (const result of results) {
      try {
        if (result.deducted <= 0) continue;
        const buckets = bucketMap.get(result.studentId);
        if (!buckets) continue;
        const student = studentMap.get(result.studentId);
        if (!student) continue;
        const lead = leadByStudent.get(result.studentId);
        if (!lead?.salesUser) continue;

        for (const bucket of buckets) {
          if (bucket.totalRemains <= 0) continue;
          if (bucket.totalRemains > salesThreshold) continue;
          void sendSalesLowBalanceNotification({
            studentId: result.studentId,
            studentName: student.name,
            studentMobile: student.mobile,
            courseName,
            remainingHours: bucket.totalRemains,
            bucketKey: bucket.key,
            bucketLabel: bucket.label,
            preloadedLead: lead,
          });
        }
      } catch (err) {
        console.error(`[Sales余额通知] 考勤后检查学生 ${result.studentId} 失败:`, err);
      }
    }

  } catch (err) {
    console.error("[考勤通知] 批量推送失败:", err);
  }
}

// ========== 家长通知：补课安排 ==========

/** 补课安排后通知家长（异步） */
export async function sendRemedialNotification(remedialId: string): Promise<void> {
  try {
    const templateId = process.env.WECHAT_REMEDIAL_ARRANGE_TEMPLATE_ID;
    if (!templateId) {
      console.log("[补课安排通知] 缺少 WECHAT_REMEDIAL_ARRANGE_TEMPLATE_ID 配置，跳过推送");
      return;
    }

    const remedial = await prisma.remedial.findUnique({
      where: { id: remedialId },
      include: {
        student: {
          select: {
            name: true,
            memberUser: { select: { id: true, wechatMpOpenId: true } },
          },
        },
        attendance: {
          select: {
            schedule: {
              select: { class: { select: { name: true, courseId: true, course: { select: { name: true } } } } },
            },
          },
        },
        // 插班补课：从目标排课获取老师
        schedule: {
          select: {
            scheduleDate: true,
            startTime: true,
            teacher: { select: { nickname: true } },
          },
        },
      },
    });

    if (!remedial?.student?.memberUser?.wechatMpOpenId) {
      console.log(`[补课安排通知] 学生家长未绑定微信，跳过推送`);
      return;
    }

    const openId = remedial.student.memberUser.wechatMpOpenId;
    const memberId = remedial.student.memberUser.id;
    const courseName = remedial.attendance?.schedule?.class?.course?.name
      || remedial.attendance?.schedule?.class?.name || "未知课程";

    // 补课时间：插班补课取目标排课时间，单独补课取自定义时间
    let timeStr = "待定";
    if (remedial.remedialType === 1 && remedial.schedule) {
      const sd = new Date(remedial.schedule.scheduleDate);
      const sdStr = `${sd.getUTCFullYear()}-${String(sd.getUTCMonth() + 1).padStart(2, "0")}-${String(sd.getUTCDate()).padStart(2, "0")}`;
      timeStr = `${sdStr} ${remedial.schedule.startTime}`;
    } else if (remedial.remedialDate) {
      const rd = new Date(remedial.remedialDate);
      const rdStr = `${rd.getUTCFullYear()}-${String(rd.getUTCMonth() + 1).padStart(2, "0")}-${String(rd.getUTCDate()).padStart(2, "0")}`;
      timeStr = remedial.startTime ? `${rdStr} ${remedial.startTime}` : rdStr;
    }

    // 补课教师：插班补课取目标排课老师
    const teacherName = remedial.schedule?.teacher?.nickname || "待定";

    // 模板：补课申请成功通知 — thing1=姓名, thing6=补课课程, time2=补课时间, thing5=补课教师
    const data = {
      thing1: { value: remedial.student.name },
      thing6: { value: courseName.slice(0, 20) },
      time2: { value: timeStr },
      thing5: { value: teacherName.slice(0, 20) },
    };

    const notification = await prisma.wechatNotification.create({
      data: {
        memberUserId: memberId,
        type: "remedial_arranged",
        templateId,
        openId,
        content: { touser: openId, template_id: templateId, data } as unknown as Prisma.InputJsonValue,
        status: 0,
        relatedId: remedialId,
      },
    });

    const sendResult = await sendTemplateMessage(openId, templateId, data);

    await prisma.wechatNotification.update({
      where: { id: notification.id },
      data: {
        status: sendResult.errcode === 0 ? 1 : 2,
        wechatMsgId: sendResult.msgid ? String(sendResult.msgid) : null,
        errorMsg: sendResult.errcode !== 0 ? `${sendResult.errcode}: ${sendResult.errmsg}` : null,
      },
    });
  } catch (err) {
    console.error("[补课安排通知] 推送失败:", err);
  }
}

/** 补课完成后通知家长（异步） */
export async function sendRemedialCompleteNotification(remedialId: string): Promise<void> {
  try {
    const templateId = process.env.WECHAT_REMEDIAL_COMPLETE_TEMPLATE_ID;
    if (!templateId) {
      console.log("[补课完成通知] 缺少 WECHAT_REMEDIAL_COMPLETE_TEMPLATE_ID 配置，跳过推送");
      return;
    }

    const remedial = await prisma.remedial.findUnique({
      where: { id: remedialId },
      include: {
        student: {
          select: {
            id: true,
            name: true,
            memberUser: { select: { id: true, wechatMpOpenId: true } },
          },
        },
        attendance: {
          select: {
            schedule: {
              select: {
                class: { select: { courseId: true, course: { select: { name: true } }, name: true } },
              },
            },
          },
        },
        schedule: {
          select: { scheduleDate: true, startTime: true, endTime: true },
        },
      },
    });

    if (!remedial?.student?.memberUser?.wechatMpOpenId) {
      console.log(`[补课完成通知] 学生家长未绑定微信，跳过推送`);
      return;
    }

    const openId = remedial.student.memberUser.wechatMpOpenId;
    const memberId = remedial.student.memberUser.id;
    const courseName = remedial.attendance?.schedule?.class?.course?.name
      || remedial.attendance?.schedule?.class?.name || "未知课程";

    // 补课时间
    let timeStr = "已完成";
    if (remedial.remedialType === 1 && remedial.schedule) {
      const sd = new Date(remedial.schedule.scheduleDate);
      const sdStr = `${sd.getUTCFullYear()}-${String(sd.getUTCMonth() + 1).padStart(2, "0")}-${String(sd.getUTCDate()).padStart(2, "0")}`;
      timeStr = remedial.schedule.startTime
        ? `${sdStr} ${remedial.schedule.startTime}~${remedial.schedule.endTime}`
        : sdStr;
    } else if (remedial.remedialDate) {
      const rd = new Date(remedial.remedialDate);
      const rdStr = `${rd.getUTCFullYear()}-${String(rd.getUTCMonth() + 1).padStart(2, "0")}-${String(rd.getUTCDate()).padStart(2, "0")}`;
      timeStr = remedial.startTime
        ? `${rdStr} ${remedial.startTime}~${remedial.endTime}`
        : rdStr;
    }

    // 消耗课时
    const deducted = remedial.deduct || 0;

    // 剩余课时
    let balanceStr = "-";
    const courseId = remedial.attendance?.schedule?.class?.courseId;
    if (courseId) {
      const ch = await prisma.classHour.aggregate({
        where: { studentId: remedial.studentId, courseId, deprecated: false },
        _sum: { periodRemains: true },
      });
      balanceStr = String(ch._sum.periodRemains ?? 0);
    }

    // 模板：补课完成提醒 — thing8=学生姓名, thing1=课程名称, time5=补课时间, character_string4=消耗课时, character_string2=剩余课时
    const data = {
      thing8: { value: remedial.student.name },
      thing1: { value: courseName.slice(0, 20) },
      time5: { value: timeStr },
      character_string4: { value: String(deducted) },
      character_string2: { value: balanceStr },
    };

    const notification = await prisma.wechatNotification.create({
      data: {
        memberUserId: memberId,
        type: "remedial_completed",
        templateId,
        openId,
        content: { touser: openId, template_id: templateId, data } as unknown as Prisma.InputJsonValue,
        status: 0,
        relatedId: remedialId,
      },
    });

    const sendResult = await sendTemplateMessage(openId, templateId, data);

    await prisma.wechatNotification.update({
      where: { id: notification.id },
      data: {
        status: sendResult.errcode === 0 ? 1 : 2,
        wechatMsgId: sendResult.msgid ? String(sendResult.msgid) : null,
        errorMsg: sendResult.errcode !== 0 ? `${sendResult.errcode}: ${sendResult.errmsg}` : null,
      },
    });
  } catch (err) {
    console.error("[补课完成通知] 推送失败:", err);
  }
}

// ========== 课时余额不足提醒（家长 + 销售双通道，分形态分桶） ==========

/**
 * 家长侧 — 同自然日内同学生+同形态去重
 * 阈值 env: CLASS_HOUR_LOW_THRESHOLD（生产配 4）
 * batchAttendance 后的家长通知主路径是 sendAttendanceNotifications；本函数是非批量点名场景的兜底
 */
export async function checkAndNotifyParentLowBalance(classHourId: string): Promise<void> {
  try {
    const threshold = parseInt(process.env.CLASS_HOUR_LOW_THRESHOLD || "4", 10);

    const classHour = await prisma.classHour.findUnique({
      where: { id: classHourId },
      include: {
        student: {
          select: {
            id: true,
            name: true,
            memberUser: { select: { id: true, wechatMpOpenId: true } },
          },
        },
        course: { select: { name: true } },
      },
    });
    if (!classHour || classHour.deprecated) return;
    // 现行体系 classHour 有 accountType(courseId 也有但跨账户池化,按 courseId 查口径偏小)→ 按账户键查
    const chAccountType = toAccountType(classHour.accountType);
    if (!classHour.courseId && !chAccountType) return;
    if (!classHour.student.memberUser?.wechatMpOpenId) return; // 站内消息也需要 memberUserId

    const buckets = await getBalanceBuckets(prisma, classHour.studentId, {
      courseId: classHour.courseId,
      accountType: chAccountType,
      rootCategoryId: classHour.rootCategoryId,
    });
    const courseName = classHour.course?.name || "未知课程";

    for (const bucket of buckets) {
      if (bucket.totalRemains <= 0) continue;
      if (bucket.totalRemains > threshold) continue;
      await sendLowBalanceNotification({
        studentId: classHour.studentId,
        studentName: classHour.student.name,
        courseName,
        remainingHours: bucket.totalRemains,
        memberUserId: classHour.student.memberUser.id,
        openId: classHour.student.memberUser.wechatMpOpenId,
        bucketKey: bucket.key,
        bucketLabel: bucket.label,
      });
    }
  } catch (err) {
    console.error(`[Parent余额通知] classHour ${classHourId} 检查失败:`, err);
  }
}

export async function checkAndNotifySalesLowBalance(classHourId: string): Promise<void> {
  try {
    const threshold = parseInt(process.env.SALES_LOW_BALANCE_THRESHOLD || "24", 10);

    const classHour = await prisma.classHour.findUnique({
      where: { id: classHourId },
      include: {
        student: { select: { id: true, name: true, mobile: true } },
        course: { select: { name: true } },
      },
    });
    if (!classHour || classHour.deprecated) return;
    const chAccountType = toAccountType(classHour.accountType);
    if (!classHour.courseId && !chAccountType) return;

    // 分桶聚合（现行 regular/holiday；历史 rolling/seasonal），任一桶 ≤ 阈值触发
    const buckets = await getBalanceBuckets(prisma, classHour.studentId, {
      courseId: classHour.courseId,
      accountType: chAccountType,
      rootCategoryId: classHour.rootCategoryId,
    });
    const courseName = classHour.course?.name || "未知课程";

    for (const bucket of buckets) {
      if (bucket.totalRemains <= 0) continue;
      if (bucket.totalRemains > threshold) continue;
      await sendSalesLowBalanceNotification({
        studentId: classHour.studentId,
        studentName: classHour.student.name,
        studentMobile: classHour.student.mobile,
        courseName,
        remainingHours: bucket.totalRemains,
        bucketKey: bucket.key,
        bucketLabel: bucket.label,
      });
    }
  } catch (err) {
    console.error(`[Sales余额通知] classHour ${classHourId} 检查失败:`, err);
  }
}

/**
 * 课时余额不足 → 通知课程顾问（Sales）
 * 使用"欠费催缴通知"模板（WECHAT_LOW_BALANCE_TEMPLATE_ID）
 * thing3 字段填学生电话（方便顾问直接联系）
 * 去重：同学生+同 sales，24 小时内不重复发送
 */
async function sendSalesLowBalanceNotification(params: {
  studentId: string;
  studentName: string;
  studentMobile: string | null;
  courseName: string;
  remainingHours: number;
  bucketKey: string;
  bucketLabel: string;
  /** 预拉的 Lead（含 salesUser），调用方批量场景避免 N+1 */
  preloadedLead?: { salesUser: { id: string; wechatMpOpenId: string | null } | null } | null;
}): Promise<void> {
  try {
    const templateId = process.env.WECHAT_LOW_BALANCE_TEMPLATE_ID;

    const lead = params.preloadedLead ?? await prisma.lead.findFirst({
      where: { studentId: params.studentId },
      include: {
        salesUser: { select: { id: true, wechatMpOpenId: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    if (!lead?.salesUser) {
      console.log(`[Sales余额通知] 学生 ${params.studentId} 无课程顾问，跳过`);
      return;
    }
    const salesUserId = lead.salesUser.id;
    const salesOpenId = lead.salesUser.wechatMpOpenId;
    const modeLabel = params.bucketLabel;
    const dedupeRelatedId = `${params.studentId}:${params.bucketKey}`;
    const todayStart = startOfTodayShanghai();

    // 站内 + 微信查重并行（独立索引）
    const [recentInbox, recentWechat] = await Promise.all([
      prisma.notification.findFirst({
        where: {
          userId: salesUserId,
          type: "sales_low_balance",
          relatedId: dedupeRelatedId,
          createdAt: { gte: todayStart },
        },
      }),
      templateId && salesOpenId
        ? prisma.wechatNotification.findFirst({
            where: {
              userId: salesUserId,
              type: "sales_low_balance",
              relatedId: dedupeRelatedId,
              status: 1,
              createdAt: { gte: todayStart },
            },
          })
        : Promise.resolve(null),
    ]);

    if (!recentInbox) {
      await prisma.notification.create({
        data: {
          userId: salesUserId,
          type: "sales_low_balance",
          title: `${params.studentName}（${modeLabel}）课时仅剩 ${params.remainingHours} 课时`,
          body: {
            studentId: params.studentId,
            studentName: params.studentName,
            studentMobile: params.studentMobile,
            courseName: params.courseName,
            deliveryMode: params.bucketKey,
            deliveryModeLabel: modeLabel,
            remainingHours: params.remainingHours,
            actionHint: "请尽快联系家长续费",
          } as unknown as Prisma.InputJsonValue,
          relatedType: "student",
          relatedId: dedupeRelatedId,
        },
      });
    }

    if (!templateId || !salesOpenId) return;
    if (recentWechat) return;

    const data = {
      thing20: { value: params.studentName.slice(0, 20) },
      thing3: { value: params.studentMobile || "-" },
      character_string9: { value: String(params.remainingHours) },
      const15: { value: `${modeLabel}请尽快续费` },
    };

    const notification = await prisma.wechatNotification.create({
      data: {
        userId: salesUserId,
        type: "sales_low_balance",
        templateId,
        openId: salesOpenId,
        content: { touser: salesOpenId, template_id: templateId, data } as unknown as Prisma.InputJsonValue,
        status: 0,
        relatedId: dedupeRelatedId,
      },
    });

    const sendResult = await sendTemplateMessage(salesOpenId, templateId, data);

    await prisma.wechatNotification.update({
      where: { id: notification.id },
      data: {
        status: sendResult.errcode === 0 ? 1 : 2,
        wechatMsgId: sendResult.msgid ? String(sendResult.msgid) : null,
        errorMsg: sendResult.errcode !== 0 ? `${sendResult.errcode}: ${sendResult.errmsg}` : null,
      },
    });
  } catch (err) {
    console.error(`[Sales余额通知] 学生 ${params.studentId} 推送失败:`, err);
  }
}

/** 课时余额不足提醒（家长侧；分形态分别去重，自然日内同 学生+形态 一条） */
async function sendLowBalanceNotification(params: {
  studentId: string;
  studentName: string;
  courseName: string;
  remainingHours: number;
  memberUserId: string;
  openId: string;
  bucketKey: string;
  bucketLabel: string;
}): Promise<void> {
  const { studentId, studentName, courseName, remainingHours, memberUserId, openId, bucketKey, bucketLabel } = params;
  try {
    const templateId = process.env.WECHAT_LOW_BALANCE_TEMPLATE_ID;
    const modeLabel = bucketLabel;
    const dedupeRelatedId = `${studentId}:${bucketKey}`;
    const todayStart = startOfTodayShanghai();

    // 站内 + 微信查重并行（独立索引）
    const [recentInbox, recentWechat] = await Promise.all([
      prisma.notification.findFirst({
        where: {
          memberUserId,
          type: "parent_renewal_urgent",
          relatedId: dedupeRelatedId,
          createdAt: { gte: todayStart },
        },
      }),
      templateId
        ? prisma.wechatNotification.findFirst({
            where: {
              memberUserId,
              type: "class_hour_low",
              relatedId: dedupeRelatedId,
              status: 1,
              createdAt: { gte: todayStart },
            },
          })
        : Promise.resolve(null),
    ]);

    if (!recentInbox) {
      await prisma.notification.create({
        data: {
          memberUserId,
          type: "parent_renewal_urgent",
          title: `${studentName}（${modeLabel}）课时仅剩 ${remainingHours} 课时，请尽快续费`,
          body: {
            studentId,
            studentName,
            courseName,
            deliveryMode: bucketKey,
            deliveryModeLabel: modeLabel,
            remainingHours,
            actionHint: "课时即将耗尽，请尽快续费以免影响上课",
          } as unknown as Prisma.InputJsonValue,
          relatedType: "student",
          relatedId: dedupeRelatedId,
        },
      });
    }

    if (!templateId) return;
    if (recentWechat) return;

    const data = {
      thing20: { value: studentName.slice(0, 20) },
      thing3: { value: `${modeLabel}-${courseName}`.slice(0, 20) },
      character_string9: { value: String(remainingHours) },
      const15: { value: "请尽快续费" },
    };

    const notification = await prisma.wechatNotification.create({
      data: {
        memberUserId,
        type: "class_hour_low",
        templateId,
        openId,
        content: { touser: openId, template_id: templateId, data } as unknown as Prisma.InputJsonValue,
        status: 0,
        relatedId: dedupeRelatedId,
      },
    });

    const sendResult = await sendTemplateMessage(openId, templateId, data);

    await prisma.wechatNotification.update({
      where: { id: notification.id },
      data: {
        status: sendResult.errcode === 0 ? 1 : 2,
        wechatMsgId: sendResult.msgid ? String(sendResult.msgid) : null,
        errorMsg: sendResult.errcode !== 0 ? `${sendResult.errcode}: ${sendResult.errmsg}` : null,
      },
    });
  } catch (err) {
    console.error(`[余额通知] 学生 ${studentId} 推送失败:`, err);
  }
}

// ========== 转岗通知（给业务接收人） ==========

/** 业务接收人收到转岗通知（异步执行，不阻塞 transfer 主流程） */
export async function sendUserTransferNotification(
  recipientUserId: string,
  fromUserNickname: string,
  itemsSummary: string,
  totalCount: number,
): Promise<void> {
  try {
    const recipient = await prisma.user.findUnique({
      where: { id: recipientUserId },
      select: { wechatMpOpenId: true, nickname: true },
    });
    if (!recipient?.wechatMpOpenId) {
      console.log(`[转岗通知] 接收人 ${recipientUserId} 未绑定微信，跳过`);
      return;
    }

    const templateId = process.env.WECHAT_USER_TRANSFER_TEMPLATE_ID;
    if (!templateId) {
      console.warn("[转岗通知] 缺少 WECHAT_USER_TRANSFER_TEMPLATE_ID 配置，跳过推送");
      return;
    }

    const now = new Date();
    const timeStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    const data = {
      thing1: { value: fromUserNickname },
      thing2: { value: itemsSummary || "无" },
      character_string3: { value: String(totalCount) },
      time4: { value: timeStr },
    };

    const notification = await prisma.wechatNotification.create({
      data: {
        userId: recipientUserId,
        type: "user_transfer",
        templateId,
        openId: recipient.wechatMpOpenId,
        content: { touser: recipient.wechatMpOpenId, template_id: templateId, data } as unknown as Prisma.InputJsonValue,
        status: 0,
      },
    });

    const result = await sendTemplateMessage(recipient.wechatMpOpenId, templateId, data);
    await prisma.wechatNotification.update({
      where: { id: notification.id },
      data: {
        status: result.errcode === 0 ? 1 : 2,
        wechatMsgId: result.msgid ? String(result.msgid) : null,
        errorMsg: result.errcode !== 0 ? `${result.errcode}: ${result.errmsg}` : null,
      },
    });
    console.log(`[转岗通知] 已推送给 ${recipient.nickname}: errcode=${result.errcode}`);
  } catch (err) {
    console.error(`[转岗通知] 接收人 ${recipientUserId} 推送失败:`, err);
  }
}
