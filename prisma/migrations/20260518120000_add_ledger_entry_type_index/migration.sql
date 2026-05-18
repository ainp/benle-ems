-- AddIndex: ClassHourLedger 加复合索引 (entryType, classHourId)
-- 用途：P2.7 学员资产负债表 raw SQL 走 entryType='ATTENDANCE' 过滤；
-- 历史只有 (classHourId)/(sourceType,sourceId)/(createdAt) 单列索引，prod 10w+ 行走 Seq Scan。
-- 幂等：IF NOT EXISTS，dev/prod 都安全。
CREATE INDEX IF NOT EXISTS "idx_ledger_entry_type_class" ON "class_hour_ledger" ("entryType", "classHourId");
