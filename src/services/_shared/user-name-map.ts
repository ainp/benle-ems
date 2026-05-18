/**
 * 共享 helper：批量加载 User 显示名映射。
 *
 * 收敛 `findMany({id: {in}, select: {id, nickname, username}}) → Object.fromEntries`
 * 模式在 report-sales-dashboard / report-teaching / report-sales-visit-breakdown 的 3 份重复。
 */

import { prisma } from "@/lib/prisma";

/**
 * 入参：userIds 数组（去重 / 不去重均可，内部走 in 查询）。
 * 出参：Record<userId, displayName>；displayName = nickname ?? username ?? id。
 * 空数组返回空对象，不发查询。
 */
export async function loadUserNameMap(userIds: string[]): Promise<Record<string, string>> {
  if (userIds.length === 0) return {};
  const users = await prisma.user.findMany({
    where: { id: { in: userIds } },
    select: { id: true, nickname: true, username: true },
  });
  return Object.fromEntries(users.map((u) => [u.id, u.nickname ?? u.username ?? u.id]));
}
