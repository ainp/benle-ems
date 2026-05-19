/**
 * Bull Board 完整 UI 启动器（sidecar 模式）
 *
 * 策略：在同一 Node 进程内启动一个 expressApp 监听 127.0.0.1:BULL_BOARD_PORT（默认 3003）。
 * Next.js Route Handler `/admin/jobs/board/[[...path]]` 做 super_admin 鉴权后
 * 通过 fetch 反代到此 expressApp。
 *
 * 容器外永不暴露 3003，仅同进程内访问。
 *
 * 用 webpackIgnore 注释避免 webpack 把 express / @bull-board 打包进 instrumentation
 * 链路（这些包含 Node 内置模块或 require 表达式）。
 *
 * 文档：docs/cron-catalog.md
 */

import { JOB_CATALOG } from "./catalog";
import { getQueue } from "./queue";

const BULL_BOARD_PORT = Number(process.env.BULL_BOARD_PORT ?? "3003");
const BULL_BOARD_BASE_PATH = "/admin/jobs/board";

let started = false;

export function getBullBoardBasePath(): string {
  return BULL_BOARD_BASE_PATH;
}

export function getBullBoardInternalUrl(): string {
  return `http://127.0.0.1:${BULL_BOARD_PORT}`;
}

export async function startBullBoardServer(): Promise<void> {
  if (started) return;
  started = true;

  // webpackIgnore 强制 dynamic import 由 Node 运行时解析，不进 webpack 打包
  const [expressMod, apiMod, adapterMod, expressAdapterMod] = await Promise.all([
    import(/* webpackIgnore: true */ "express"),
    import(/* webpackIgnore: true */ "@bull-board/api"),
    import(/* webpackIgnore: true */ "@bull-board/api/bullMQAdapter"),
    import(/* webpackIgnore: true */ "@bull-board/express"),
  ]);
  const express = expressMod.default ?? expressMod;
  const { createBullBoard } = apiMod;
  const { BullMQAdapter } = adapterMod;
  const { ExpressAdapter } = expressAdapterMod;

  const serverAdapter = new ExpressAdapter();
  serverAdapter.setBasePath(BULL_BOARD_BASE_PATH);

  const queues = JOB_CATALOG.map((cfg) => new BullMQAdapter(getQueue(cfg.name)));
  createBullBoard({ queues, serverAdapter });

  const app = express();
  app.use(BULL_BOARD_BASE_PATH, serverAdapter.getRouter());

  await new Promise<void>((resolve, reject) => {
    const srv = app.listen(BULL_BOARD_PORT, "127.0.0.1", () => {
      console.log(`[bull-board] sidecar 已启动 127.0.0.1:${BULL_BOARD_PORT}${BULL_BOARD_BASE_PATH}`);
      resolve();
    });
    srv.on("error", reject);
  });
}
