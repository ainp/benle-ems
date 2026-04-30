import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getSetting } from "@/lib/system-settings";
import {
  transformHolidayCn,
  type HolidayCnInput,
  type HolidayPresetItem,
} from "@/lib/holiday-cn-transformer";

/** GET /api/holiday-preset-sources — 已加载年份列表 */
async function handleGet(_req: NextRequest, ctx: AuthContext) {
  if (!isSuperAdmin(ctx.roles)) {
    return error("FORBIDDEN", "仅超级管理员可访问", 403);
  }
  const rows = await prisma.holidayPresetSource.findMany({
    orderBy: { year: "asc" },
    select: {
      id: true,
      year: true,
      source: true,
      data: true,
      fetchedAt: true,
    },
  });
  const list = rows.map((r) => ({
    id: r.id,
    year: r.year,
    source: r.source,
    count: Array.isArray(r.data) ? r.data.length : 0,
    fetchedAt: r.fetchedAt,
  }));
  return success(list);
}

/** POST /api/holiday-preset-sources/fetch — body: { year } */
async function handlePost(request: NextRequest, ctx: AuthContext) {
  if (!isSuperAdmin(ctx.roles)) {
    return error("FORBIDDEN", "仅超级管理员可访问", 403);
  }
  const body = (await request.json()) as { year?: number };
  const year = Number(body.year);
  if (!year || year < 2020 || year > 2100) {
    return error("VALIDATION_ERROR", "年份必须是 2020-2100 之间的整数");
  }

  const baseUrl = await getSetting("proxy.holiday_cn_base");
  if (!baseUrl) {
    return error("VALIDATION_ERROR", "未配置 holiday_cn_base 代理地址");
  }
  const url = `${baseUrl.replace(/\/+$/, "")}/${year}.json`;

  let raw: HolidayCnInput;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) {
      return error(
        "FETCH_FAILED",
        `拉取失败 (${res.status})：${url}。请检查代理设置 / 该年份是否已发布`,
        502,
      );
    }
    raw = (await res.json()) as HolidayCnInput;
  } catch (e) {
    const msg = e instanceof Error ? e.message : "网络错误";
    return error("FETCH_FAILED", `拉取失败：${msg}（URL=${url}）`, 502);
  }

  if (!raw || raw.year !== year || !Array.isArray(raw.days)) {
    return error("FETCH_FAILED", `数据格式异常：year=${raw?.year}, days=${raw?.days?.length}`);
  }

  const items: HolidayPresetItem[] = transformHolidayCn(raw);

  // upsert 到 DB
  const saved = await prisma.holidayPresetSource.upsert({
    where: { year },
    update: {
      source: "holiday-cn",
      data: items as object,
      fetchedAt: new Date(),
      fetchedBy: ctx.userId,
    },
    create: {
      year,
      source: "holiday-cn",
      data: items as object,
      fetchedBy: ctx.userId,
    },
  });

  return success({ year, count: items.length, id: saved.id });
}

export const GET = withAuth(handleGet);
export const POST = withAuth(handlePost);
