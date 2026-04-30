import { prisma } from "@/lib/prisma";
import { SYSTEM_SETTING_DEFAULTS } from "./system-settings-defaults";

/** 读配置：DB 优先，回退到代码默认值；都没则返回空字符串 */
export async function getSetting(key: string): Promise<string> {
  const row = await prisma.systemSetting.findUnique({
    where: { key },
    select: { value: true },
  });
  if (row) return row.value;
  return SYSTEM_SETTING_DEFAULTS[key]?.value ?? "";
}

/** 写配置：upsert（不存在则按 defaults 创建并填 metadata） */
export async function setSetting(key: string, value: string): Promise<void> {
  const def = SYSTEM_SETTING_DEFAULTS[key];
  if (!def) {
    throw new Error(`未知的配置项：${key}（请先在 SYSTEM_SETTING_DEFAULTS 中登记）`);
  }
  await prisma.systemSetting.upsert({
    where: { key },
    update: { value },
    create: {
      key,
      value,
      category: def.category,
      label: def.label,
      description: def.description,
    },
  });
}

/** 列出某 category 下的所有配置（含未在 DB 中的默认项） */
export async function listSettings(category?: string) {
  const dbRows = await prisma.systemSetting.findMany({
    where: category ? { category } : undefined,
    orderBy: { key: "asc" },
  });
  const dbMap = new Map(dbRows.map((r) => [r.key, r]));

  // 合并默认值（DB 中未保存的项也展示）
  const result: {
    key: string;
    value: string;
    category: string;
    label: string;
    description: string;
    isDefault: boolean;
    updatedAt: Date | null;
  }[] = [];

  for (const [key, def] of Object.entries(SYSTEM_SETTING_DEFAULTS)) {
    if (category && def.category !== category) continue;
    const row = dbMap.get(key);
    result.push({
      key,
      value: row?.value ?? def.value,
      category: def.category,
      label: def.label,
      description: def.description,
      isDefault: !row || row.value === def.value,
      updatedAt: row?.updatedAt ?? null,
    });
  }
  return result;
}

/** 重置某项为默认值（删除 DB 行） */
export async function resetSetting(key: string): Promise<void> {
  await prisma.systemSetting.deleteMany({ where: { key } });
}
