-- 作业图片批注 · 双轨存储（矢量 JSON + 合成 PNG）
-- 业务需求：教师在小程序/PC 端给学生提交的图片打 ✓勾/✗叉/○圈/手绘笔触
--   - `annotations` 已存在（矢量 shapes JSON），用于教师二次编辑
--   - 新增 `annotatedFileKey` / `annotatedFileUrl`，存合成 PNG，家长端直接用 <Image> 显示
-- 字段均可空，老数据不受影响。

ALTER TABLE "homework_attachments"
  ADD COLUMN IF NOT EXISTS "annotatedFileKey" VARCHAR(500);

ALTER TABLE "homework_attachments"
  ADD COLUMN IF NOT EXISTS "annotatedFileUrl" VARCHAR(1000);
