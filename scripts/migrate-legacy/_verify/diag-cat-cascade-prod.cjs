// 诊断：事务内 re-id 英文戏剧课程后，常规课 B 的 parentId 是否被 cascade 更新（最后 rollback）。
// docker exec app-claude node /app/diag-cat-cascade-prod.cjs
const { PrismaClient } = require("@prisma/client");
const url = process.env.DIRECT_URL || process.env.DATABASE_URL;
const p = new PrismaClient({ datasources: { db: { url } } });
async function main() {
  try {
    await p.$transaction(async (tx) => {
      const en = await tx.courseCategory.findFirst({ where: { name: "英文戏剧课程", parentId: null }, select: { id: true } });
      const cn = await tx.courseCategory.findFirst({ where: { name: "中文戏剧课程", parentId: null }, select: { id: true } });
      console.log("英文戏剧课程 id:", en && en.id, "| 中文戏剧课程 id:", cn && cn.id);
      const before = await tx.courseCategory.findMany({ where: { name: "常规课" }, select: { id: true, parentId: true } });
      console.log("【re-id 前】常规课们:", JSON.stringify(before));

      // 模拟 #1：re-id 英文戏剧课程 → seed-cat-en-drama
      await tx.courseCategory.update({ where: { id: en.id }, data: { id: "seed-cat-en-drama" } });
      const afterEn = await tx.courseCategory.findMany({ where: { name: "常规课" }, select: { id: true, parentId: true } });
      console.log("【re-id 英文戏剧后】常规课们:", JSON.stringify(afterEn));
      const hit1 = await tx.courseCategory.findMany({ where: { name: "常规课", parentId: "seed-cat-en-drama" }, select: { id: true } });
      console.log("findMany{常规课, parentId:seed-cat-en-drama} 命中:", hit1.length, JSON.stringify(hit1));

      // 模拟 #3：re-id 中文戏剧课程 → seed-cat-cn-drama
      await tx.courseCategory.update({ where: { id: cn.id }, data: { id: "seed-cat-cn-drama" } });
      const afterCn = await tx.courseCategory.findMany({ where: { name: "常规课" }, select: { id: true, parentId: true } });
      console.log("【re-id 中文戏剧后】常规课们:", JSON.stringify(afterCn));
      const hit2 = await tx.courseCategory.findMany({ where: { name: "常规课", parentId: "seed-cat-cn-drama" }, select: { id: true } });
      console.log("findMany{常规课, parentId:seed-cat-cn-drama} 命中:", hit2.length, JSON.stringify(hit2));

      throw new Error("ROLLBACK_DIAG");
    }, { timeout: 60000 });
  } catch (e) {
    console.log(e.message === "ROLLBACK_DIAG" ? "↩️ rollback ok" : "FATAL: " + e.message);
    if (e.message !== "ROLLBACK_DIAG") throw e;
  }
}
main().catch((e) => { console.error(e.message); process.exit(1); }).finally(() => p.$disconnect());
