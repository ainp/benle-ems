/**
 * 作业相关微信通知服务
 * - 布置作业 → 通知家长（MemberUser）→ 跳转小程序作业详情
 * - 学生提交 → 通知布置老师 → 跳转小程序作业详情
 * - 批改完成 → 通知家长（MemberUser）→ 跳转小程序作业详情
 *
 * 注意：需要在微信公众平台申请 3 个模板，并配置环境变量：
 * - WECHAT_HOMEWORK_ASSIGN_TEMPLATE_ID   (布置作业通知)
 * - WECHAT_HOMEWORK_SUBMIT_TEMPLATE_ID   (学生提交通知)
 * - WECHAT_HOMEWORK_GRADE_TEMPLATE_ID    (批改完成通知)
 */

import { prisma } from "@/lib/prisma";
import { sendTemplateMessage, type TemplateMessageData } from "@/lib/wechat";

/** 构建小程序跳转参数（WECHAT_MINI_APP_ID 未配置时返回 undefined，降级为纯通知） */
function buildMiniLink(pagepath: string) {
  const appid = process.env.WECHAT_MINI_APP_ID;
  return appid ? { appid, pagepath } : undefined;
}

/** 发送模板消息，带小程序跳转失败时自动降级重试 */
async function sendWithFallback(
  openId: string,
  templateId: string,
  data: TemplateMessageData,
  miniprogram: ReturnType<typeof buildMiniLink>,
) {
  let result = await sendTemplateMessage(openId, templateId, data, miniprogram);

  // 带 miniprogram 发送失败（40013=appid 无效/未关联），去掉后重试
  if (result.errcode !== 0 && miniprogram) {
    console.log(`[作业通知] 带小程序跳转发送失败(${result.errcode})，去掉 miniprogram 重试`);
    result = await sendTemplateMessage(openId, templateId, data);
  }

  if (result.errcode !== 0) {
    console.error(`[作业通知] 发送失败: errcode=${result.errcode}, errmsg=${result.errmsg}`);
  }
}

/**
 * 布置作业后通知家长
 * Student → MemberUser.wechatMpOpenId → 跳转小程序作业详情
 */
export async function notifyHomeworkAssigned(homeworkId: string): Promise<void> {
  const templateId = process.env.WECHAT_HOMEWORK_ASSIGN_TEMPLATE_ID;
  if (!templateId) return;

  try {
    const homework = await prisma.homework.findUnique({
      where: { id: homeworkId },
      include: {
        class: { select: { name: true } },
        students: {
          include: {
            student: {
              select: {
                id: true,
                name: true,
                memberUser: { select: { wechatMpOpenId: true } },
              },
            },
          },
        },
      },
    });
    if (!homework) return;

    const expiryText = homework.expiryDate
      ? new Date(homework.expiryDate).toLocaleDateString("zh-CN", { timeZone: "UTC" })
      : "无截止日期";

    for (const hs of homework.students) {
      const openId = hs.student.memberUser?.wechatMpOpenId;
      if (!openId) continue;

      const miniprogram = buildMiniLink(
        `pages/homework/detail?homeworkId=${homeworkId}&studentId=${hs.student.id}`,
      );

      await sendWithFallback(openId, templateId, {
        thing8: { value: homework.class.name.slice(0, 20) },
        thing4: { value: homework.title.slice(0, 20) },
        thing3: { value: hs.student.name.slice(0, 20) },
        time6: { value: expiryText },
      }, miniprogram).catch((err) => console.error(`[作业通知] 推送失败:`, err));
    }
  } catch (err) {
    console.error(`[作业通知] notifyHomeworkAssigned 失败:`, err);
  }
}

/**
 * 学生提交作业后通知布置老师
 * → 跳转小程序作业详情
 */
export async function notifyHomeworkSubmitted(
  homeworkId: string,
  studentId: string,
): Promise<void> {
  const templateId = process.env.WECHAT_HOMEWORK_SUBMIT_TEMPLATE_ID;
  if (!templateId) return;

  try {
    const homework = await prisma.homework.findUnique({
      where: { id: homeworkId },
      include: {
        creator: { select: { wechatMpOpenId: true } },
      },
    });
    if (!homework?.creator?.wechatMpOpenId) return;

    const student = await prisma.student.findUnique({
      where: { id: studentId },
      select: { name: true },
    });
    if (!student) return;

    const miniprogram = buildMiniLink(
      `pages/homework/detail?homeworkId=${homeworkId}&studentId=${studentId}`,
    );

    await sendWithFallback(homework.creator.wechatMpOpenId, templateId, {
      thing5: { value: student.name.slice(0, 20) },
      thing2: { value: homework.title.slice(0, 20) },
      time4: { value: new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" }) },
    }, miniprogram).catch((err) => console.error(`[作业通知] 提交通知推送失败:`, err));
  } catch (err) {
    console.error(`[作业通知] notifyHomeworkSubmitted 失败:`, err);
  }
}

/**
 * 批改完成后通知家长
 * → 跳转小程序作业详情
 */
export async function notifyHomeworkGraded(
  homeworkId: string,
  studentId: string,
): Promise<void> {
  const templateId = process.env.WECHAT_HOMEWORK_GRADE_TEMPLATE_ID;
  if (!templateId) return;

  try {
    const hwStudent = await prisma.homeworkStudent.findUnique({
      where: { homeworkId_studentId: { homeworkId, studentId } },
      include: {
        homework: { select: { title: true } },
        grader: { select: { nickname: true } },
        student: {
          select: {
            name: true,
            memberUser: { select: { wechatMpOpenId: true } },
          },
        },
      },
    });
    if (!hwStudent) return;

    const openId = hwStudent.student.memberUser?.wechatMpOpenId;
    if (!openId) return;

    const teacherName = hwStudent.grader?.nickname || "老师";

    const miniprogram = buildMiniLink(
      `pages/homework/detail?homeworkId=${homeworkId}&studentId=${studentId}`,
    );

    await sendWithFallback(openId, templateId, {
      thing1: { value: hwStudent.student.name.slice(0, 20) },
      thing7: { value: hwStudent.homework.title.slice(0, 20) },
      thing6: { value: teacherName.slice(0, 20) },
    }, miniprogram).catch((err) => console.error(`[作业通知] 批改通知推送失败:`, err));
  } catch (err) {
    console.error(`[作业通知] notifyHomeworkGraded 失败:`, err);
  }
}
