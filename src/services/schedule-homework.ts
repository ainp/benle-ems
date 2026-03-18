import { prisma } from "@/lib/prisma";
import type { CreateHomeworkInput } from "@/schemas/class";

/** 创建作业 */
export async function createHomework(input: CreateHomeworkInput) {
  const { studentIds, ...data } = input;

  return prisma.$transaction(async (tx) => {
    const homework = await tx.homework.create({
      data: {
        ...data,
        expiryDate: data.expiryDate ? new Date(data.expiryDate) : undefined,
      },
    });

    if (studentIds && studentIds.length > 0) {
      await tx.homeworkStudent.createMany({
        data: studentIds.map((sid) => ({
          homeworkId: homework.id,
          studentId: sid,
        })),
      });
    }

    return homework;
  });
}

/** 学生提交作业 */
export async function submitHomework(
  homeworkId: string,
  studentId: string,
  content: string
) {
  return prisma.homeworkStudent.upsert({
    where: { homeworkId_studentId: { homeworkId, studentId } },
    create: { homeworkId, studentId, submitted: true, content },
    update: { submitted: true, content },
  });
}
