/**
 * 旧数据迁移 - 通用工具函数
 *
 * 旧系统: MySQL (芋道源码)
 * 新系统: PostgreSQL (Prisma)
 */

import { PrismaClient } from "@prisma/client";
import mysql from "mysql2/promise";

// ========== 连接配置 ==========

export const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });

export async function createLegacyPool() {
  return mysql.createPool({
    host: process.env.LEGACY_DB_HOST || "localhost",
    port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
    user: process.env.LEGACY_DB_USER || "root",
    password: process.env.LEGACY_DB_PASSWORD || "",
    database: process.env.LEGACY_DB_NAME || "ruoyi-vue-pro",
    waitForConnections: true,
    connectionLimit: 10,
  });
}

// ========== 金额转换 ==========

/** 元(DECIMAL) → 分(INT) */
export function yuanToFen(yuan: number | string | null): number {
  if (yuan === null || yuan === undefined) return 0;
  return Math.round(Number(yuan) * 100);
}

/** 元(INT，旧系统部分字段) → 分(INT) */
export function yuanIntToFen(yuanInt: number | null): number {
  if (yuanInt === null || yuanInt === undefined) return 0;
  return yuanInt * 100;
}

/** 已经是分的字段 → 直接返回 */
export function fenDirect(fen: number | null): number {
  return fen ?? 0;
}

// ========== 时间转换 ==========

/** Java 毫秒时间戳 (BigInt) → Date */
export function msToDate(ms: number | bigint | null): Date | null {
  if (ms === null || ms === undefined) return null;
  return new Date(Number(ms));
}

/** Java LocalDate 数组 [2026, 2, 10] → Date */
export function localDateArrayToDate(arr: number[] | string | null): Date | null {
  if (!arr) return null;
  const parsed = typeof arr === "string" ? JSON.parse(arr) : arr;
  if (!Array.isArray(parsed) || parsed.length < 3) return null;
  return new Date(parsed[0], parsed[1] - 1, parsed[2]);
}

/** Java LocalTime 数组 [15, 30] → "15:30" */
export function localTimeArrayToString(arr: number[] | string | null): string {
  if (!arr) return "00:00";
  const parsed = typeof arr === "string" ? JSON.parse(arr) : arr;
  if (!Array.isArray(parsed) || parsed.length < 2) return "00:00";
  return `${String(parsed[0]).padStart(2, "0")}:${String(parsed[1]).padStart(2, "0")}`;
}

/** MySQL DateTime → Date (通常直接可用) */
export function mysqlDateToDate(d: Date | string | null): Date | null {
  if (!d) return null;
  return new Date(d);
}

// ========== 分批处理 ==========

/** 分批查询旧数据并处理 */
export async function batchProcess<T>(opts: {
  pool: mysql.Pool;
  query: string;
  batchSize?: number;
  processor: (rows: T[]) => Promise<void>;
  label: string;
}) {
  const { pool, query, batchSize = 500, processor, label } = opts;
  let offset = 0;
  let totalProcessed = 0;

  console.log(`[${label}] 开始迁移...`);

  while (true) {
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `${query} LIMIT ${batchSize} OFFSET ${offset}`
    );
    if (rows.length === 0) break;

    await processor(rows as T[]);
    totalProcessed += rows.length;
    offset += batchSize;
    console.log(`[${label}] 已处理 ${totalProcessed} 条`);
  }

  console.log(`[${label}] 迁移完成，共 ${totalProcessed} 条`);
  return totalProcessed;
}

// ========== ID 映射 ==========

/** 维护旧ID → 新ID 的映射表 */
const idMaps = new Map<string, Map<string, string>>();

export function setIdMapping(table: string, oldId: string, newId: string) {
  if (!idMaps.has(table)) idMaps.set(table, new Map());
  idMaps.get(table)!.set(oldId, newId);
}

export function getNewId(table: string, oldId: string): string | undefined {
  return idMaps.get(table)?.get(oldId);
}

export function requireNewId(table: string, oldId: string): string {
  const newId = getNewId(table, oldId);
  if (!newId) throw new Error(`[ID映射] 未找到 ${table} 的旧ID: ${oldId}`);
  return newId;
}

// ========== 旧系统 deleted 字段转换 ==========

/** BIT(1)/TINYINT deleted → deletedAt */
export function deletedToDeletedAt(deleted: number | Buffer | null): Date | null {
  if (deleted === null) return null;
  const val = Buffer.isBuffer(deleted) ? deleted[0] : Number(deleted);
  return val === 1 ? new Date() : null;
}

// ========== 课时调整类型转换 ==========

/** 旧系统 7 种调整类型 → 新系统 4 种 */
export function mapAdjustType(oldType: number): string {
  // 旧: 1=增加 2=扣减 3=赠送 4=退课 5=转出 6=转入 7=矫正
  // 新: ADD DEDUCT TRANSFER_OUT TRANSFER_IN
  const mapping: Record<number, string> = {
    1: "ADD",
    2: "DEDUCT",
    3: "ADD",       // 赠送 → 增加
    4: "DEDUCT",    // 退课 → 扣减
    5: "TRANSFER_OUT",
    6: "TRANSFER_IN",
    7: "ADD",       // 矫正按正负判断，默认ADD
  };
  return mapping[oldType] || "ADD";
}
