-- 补丁：Remedial 表对齐 schema（开发期 db push 过，但生产未 migrate）

ALTER TABLE "remedials" ADD COLUMN IF NOT EXISTS "campusId" TEXT;
ALTER TABLE "remedials" ADD COLUMN IF NOT EXISTS "deduct" INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS "remedials_campusId_idx" ON "remedials"("campusId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'remedials_campusId_fkey') THEN
    ALTER TABLE "remedials" ADD CONSTRAINT "remedials_campusId_fkey"
      FOREIGN KEY ("campusId") REFERENCES "campuses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
