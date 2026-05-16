-- 校英 SchoolIn — StudentDetail 班级归一化字段
-- 业务需求：销售跨校区查询同校同班学生（类比 LinkedIn 同事关系）
--   - schoolClass / grade 原字段保留不动（VARCHAR 纯文本，老 UI 继续读写）
--   - 旁路新增两个整型字段供高效查询 + 复合索引
-- 幂等：ADD COLUMN IF NOT EXISTS + CREATE INDEX IF NOT EXISTS，dev 已通过 db push 推过亦可安全跳过

ALTER TABLE "student_details"
  ADD COLUMN IF NOT EXISTS "normalizedGrade" INTEGER;

ALTER TABLE "student_details"
  ADD COLUMN IF NOT EXISTS "normalizedClassNo" INTEGER;

-- 校英主查询索引：按学校 + 年级 + 班号联合检索
CREATE INDEX IF NOT EXISTS "student_details_campusSchoolId_normalizedGrade_normalizedClassNo_idx"
  ON "student_details" ("campusSchoolId", "normalizedGrade", "normalizedClassNo");
