-- AlterTable
ALTER TABLE "class_hours" ADD COLUMN     "accountType" VARCHAR(10);

-- AlterTable
ALTER TABLE "classes" ADD COLUMN     "accountType" VARCHAR(10);

-- CreateIndex
CREATE INDEX "idx_classhour_dual_account" ON "class_hours"("studentId", "rootCategoryId", "accountType");

-- CreateIndex
CREATE INDEX "idx_class_category_account" ON "classes"("categoryId", "accountType");
