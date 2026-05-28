/**
 * 生产环境补丁：写入课程级别字典（dictType=class_level）
 * 幂等：已存在则 update sort/label，不存在则插入。
 *
 * 用法（在 VPS 容器内）：
 *   docker compose -f docker-compose.prod.yml exec app-claude npx tsx prisma/seed-class-levels.ts
 */
import { PrismaClient } from "@prisma/client";

// M2.6 阶段 7（lessons #209 根治）：seed 走 superuser DIRECT_URL，fallback DATABASE_URL
const prisma = new PrismaClient({
  datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL,
});

const LEVELS = [
  { label: "KP1", value: "KP1", sort: 1 },
  { label: "KP2", value: "KP2", sort: 2 },
  { label: "KP3", value: "KP3", sort: 3 },
  { label: "SD1", value: "SD1", sort: 4 },
  { label: "SD1E", value: "SD1E", sort: 5 },
  { label: "SD2", value: "SD2", sort: 6 },
  { label: "LD1", value: "LD1", sort: 7 },
  { label: "LD1E", value: "LD1E", sort: 8 },
  { label: "LD2", value: "LD2", sort: 9 },
  { label: "TL1", value: "TL1", sort: 10 },
  { label: "TL2", value: "TL2", sort: 11 },
  { label: "TL3", value: "TL3", sort: 12 },
];

async function main() {
  let created = 0;
  let updated = 0;
  for (const lvl of LEVELS) {
    const existing = await prisma.dictionary.findFirst({
      where: { dictType: "class_level", value: lvl.value },
    });
    if (existing) {
      await prisma.dictionary.update({
        where: { id: existing.id },
        data: { label: lvl.label, sort: lvl.sort, status: 1 },
      });
      updated++;
    } else {
      await prisma.dictionary.create({
        data: { dictType: "class_level", label: lvl.label, value: lvl.value, sort: lvl.sort, status: 1 },
      });
      created++;
    }
  }
  console.log(`✅ class_level 补丁完成: 新增 ${created}，更新 ${updated}`);
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => prisma.$disconnect());
