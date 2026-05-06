/**
 * Outbox 事件 worker（Phase 2 阶段 2）
 *
 * 每 5 秒扫描 outbox_events status=pending：
 * - 用 FOR UPDATE SKIP LOCKED 防止多实例重复处理（单实例也无害）
 * - 按 topic 分发到 handler 注册表
 * - 失败指数退避：next = now + 2^retryCount minutes，最多 5 次后 dead_letter
 */

import { prisma } from "@/lib/prisma";
import { HANDLERS } from "./outbox-handlers";

const MAX_RETRY = 5;
const BATCH_SIZE = 50;

interface OutboxRow {
  id: string;
  topic: string;
  payload: Record<string, unknown>;
  retryCount: number;
}

export async function processOutbox(): Promise<void> {
  // FOR UPDATE SKIP LOCKED：原子拉取一批 pending 事件
  const events = await prisma.$queryRaw<OutboxRow[]>`
    SELECT id, topic, payload, "retryCount"
    FROM outbox_events
    WHERE status = 'pending'
      AND ("nextRetryAt" IS NULL OR "nextRetryAt" < NOW())
    ORDER BY "createdAt" ASC
    LIMIT ${BATCH_SIZE}
    FOR UPDATE SKIP LOCKED
  `;

  if (events.length === 0) return;

  for (const ev of events) {
    const handlers = HANDLERS[ev.topic] ?? [];
    if (handlers.length === 0) {
      // 未注册的 topic → 直接标 delivered（避免无限重试）
      await prisma.outboxEvent.update({
        where: { id: ev.id },
        data: { status: "delivered", deliveredAt: new Date(), lastError: "no handler registered" },
      });
      continue;
    }

    let handlerError: Error | null = null;
    for (const h of handlers) {
      try {
        await h(ev.payload, ev.id);
      } catch (e) {
        handlerError = e instanceof Error ? e : new Error(String(e));
        break; // 一个 handler 失败 → 整个 event 失败重试（保证全部 handler 完成才算成功）
      }
    }

    if (!handlerError) {
      await prisma.outboxEvent.update({
        where: { id: ev.id },
        data: { status: "delivered", deliveredAt: new Date() },
      });
    } else {
      const nextRetry = ev.retryCount + 1;
      const isDead = nextRetry >= MAX_RETRY;
      const backoffMs = Math.pow(2, nextRetry) * 60 * 1000; // 1+2+4+8+16=31min
      await prisma.outboxEvent.update({
        where: { id: ev.id },
        data: {
          retryCount: nextRetry,
          lastError: handlerError.message.slice(0, 1000),
          nextRetryAt: isDead ? null : new Date(Date.now() + backoffMs),
          status: isDead ? "dead_letter" : "pending",
        },
      });
      if (isDead) {
        console.error(`[outbox] event ${ev.id} (${ev.topic}) → dead_letter after ${MAX_RETRY} retries: ${handlerError.message}`);
      }
    }
  }
}
