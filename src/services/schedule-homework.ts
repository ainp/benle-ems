import { prisma } from "@/lib/prisma";
import { runScopedTx } from "@/lib/prisma-rls-context";
import type { CreateHomeworkInput } from "@/schemas/class";
import { parseDateUTC } from "@/lib/date-utils";

/** 创建作业 */
export async function createHomework(input: CreateHomeworkInput & { creatorId: string }) {
  const { studentIds, creatorId, ...data } = input;

  return runScopedTx(async (tx) => {
    const homework = await tx.homework.create({
      data: {
        ...data,
        creatorId,
        expiryDate: data.expiryDate ? parseDateUTC(data.expiryDate) : undefined,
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
