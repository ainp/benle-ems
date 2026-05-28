/**
 * 年级自动升级脚本
 * 每年 9 月 1 日执行，将所有学生的年级按升级顺序自动升一级
 * 部署: 0 0 1 9 * docker exec app-claude npx tsx scripts/cron-grade-promotion.ts
 */

import { PrismaClient } from "@prisma/client";

const GRADE_UPGRADE_ORDER = [
  "小班", "中班", "大班",
  "一年级", "二年级", "三年级", "四年级", "五年级", "六年级",
  "七年级", "八年级", "九年级",
  "毕业",
];

async function main() {
  const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });

  try {
    // 查询所有有年级且未毕业的学生详情
    const details = await prisma.studentDetail.findMany({
      where: {
        grade: { not: null },
        NOT: { grade: "毕业" },
      },
      select: { id: true, grade: true },
    });

    console.log(`[年级升级] 发现 ${details.length} 条需要升级的记录`);

    let upgraded = 0;
    for (const detail of details) {
      const currentIndex = GRADE_UPGRADE_ORDER.indexOf(detail.grade!);
      if (currentIndex === -1 || currentIndex >= GRADE_UPGRADE_ORDER.length - 1) continue;

      const nextGrade = GRADE_UPGRADE_ORDER[currentIndex + 1];
      await prisma.studentDetail.update({
        where: { id: detail.id },
        data: { grade: nextGrade },
      });
      upgraded++;
    }

    console.log(`[年级升级] 成功升级 ${upgraded} 条记录`);
  } catch (error) {
    console.error("[年级升级] 执行失败:", error);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

main();
