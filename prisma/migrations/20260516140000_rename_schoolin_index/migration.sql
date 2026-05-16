-- 校英索引名规范化
-- 上一条 migration (20260516120000) 建的索引名 78 字符超过 PG 63 字符上限被自动截短
-- 改用 schema 中 @@index(..., map: "student_details_schoolin_idx") 显式定短名

-- 改名（PG 截短名 → 自定义短名）。两边都用 IF EXISTS / IF NOT EXISTS 兜幂等
DO $$
BEGIN
    -- 老名（PG 截短）→ 新名
    IF EXISTS (
        SELECT 1 FROM pg_class
        WHERE relname = 'student_details_campusSchoolId_normalizedGrade_normalizedClassN'
    ) AND NOT EXISTS (
        SELECT 1 FROM pg_class WHERE relname = 'student_details_schoolin_idx'
    ) THEN
        ALTER INDEX "student_details_campusSchoolId_normalizedGrade_normalizedClassN"
            RENAME TO "student_details_schoolin_idx";
    END IF;
END $$;

-- 兜底：如果上面的 rename 没跑到（如 prod 完全没建过老索引），直接保证短名索引存在
CREATE INDEX IF NOT EXISTS "student_details_schoolin_idx"
  ON "student_details" ("campusSchoolId", "normalizedGrade", "normalizedClassNo");
