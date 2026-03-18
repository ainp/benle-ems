-- CreateEnum
CREATE TYPE "AdjustType" AS ENUM ('ADD', 'DEDUCT', 'TRANSFER_OUT', 'TRANSFER_IN');

-- CreateEnum
CREATE TYPE "LedgerEntryType" AS ENUM ('PURCHASE', 'ATTENDANCE', 'ADJUST_ADD', 'ADJUST_DEDUCT', 'TRANSFER_OUT', 'TRANSFER_IN', 'REFUND', 'CORRECTION');

-- CreateTable
CREATE TABLE "campuses" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "shortName" VARCHAR(50),
    "parentId" TEXT,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "status" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "campuses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "username" VARCHAR(100) NOT NULL,
    "passwordHash" VARCHAR(255) NOT NULL,
    "nickname" VARCHAR(100) NOT NULL,
    "avatar" VARCHAR(500),
    "email" VARCHAR(200),
    "mobile" VARCHAR(20),
    "campusId" TEXT,
    "status" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "roles" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(50) NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "description" VARCHAR(200),
    "sort" INTEGER NOT NULL DEFAULT 0,
    "status" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_roles" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "roleId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_campuses" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "campusId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_campuses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dictionaries" (
    "id" TEXT NOT NULL,
    "dictType" VARCHAR(100) NOT NULL,
    "label" VARCHAR(200) NOT NULL,
    "value" VARCHAR(200) NOT NULL,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "status" INTEGER NOT NULL DEFAULT 1,
    "remark" VARCHAR(500),
    "colorType" VARCHAR(50),
    "cssClass" VARCHAR(100),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dictionaries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leads" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "campusId" TEXT NOT NULL,
    "channel" VARCHAR(50),
    "channelDetail" VARCHAR(200),
    "followUpProgress" INTEGER NOT NULL DEFAULT 0,
    "intention" INTEGER NOT NULL DEFAULT 0,
    "achievementStatus" VARCHAR(50),
    "salesUserId" TEXT,
    "telemarketingUserId" TEXT,
    "marketerUserId" TEXT,
    "remark" TEXT,
    "createdById" VARCHAR(100),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "leads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "follow_ups" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "leadId" TEXT,
    "campusId" TEXT NOT NULL,
    "contactType" INTEGER NOT NULL DEFAULT 1,
    "intention" INTEGER,
    "followUpProgress" INTEGER,
    "detail" TEXT,
    "result" VARCHAR(500),
    "followTime" TIMESTAMP(3),
    "booked" BOOLEAN NOT NULL DEFAULT false,
    "imageList" JSONB,
    "noticeTime" TIMESTAMP(3),
    "remark" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "follow_ups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "visits" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "leadId" TEXT,
    "campusId" TEXT NOT NULL,
    "visitedTime" TIMESTAMP(3) NOT NULL,
    "startTime" TIMESTAMP(3),
    "endTime" TIMESTAMP(3),
    "validTurn" BOOLEAN NOT NULL DEFAULT false,
    "questionnaire" JSONB,
    "parentName" VARCHAR(100),
    "parentRelation" VARCHAR(50),
    "parentProfession" VARCHAR(100),
    "remark" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "visits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "referrals" (
    "id" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "referrerStudentId" TEXT,
    "referrerName" VARCHAR(100),
    "referrerMobile" VARCHAR(20),
    "referralType" INTEGER,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "referrals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "students" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "nickname" VARCHAR(100),
    "mobile" VARCHAR(20),
    "gender" INTEGER,
    "birthday" TIMESTAMP(3),
    "avatar" VARCHAR(500),
    "campusId" TEXT,
    "memberUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "students_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student_details" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "nurserySchool" VARCHAR(200),
    "primarySchool" VARCHAR(200),
    "middleSchool" VARCHAR(200),
    "highSchool" VARCHAR(200),
    "grade" VARCHAR(50),
    "parentName" VARCHAR(100),
    "parentRelation" VARCHAR(50),
    "parentProfession" VARCHAR(100),
    "parentIdNo" VARCHAR(50),
    "parentIdType" VARCHAR(20),
    "areaId" VARCHAR(50),
    "detailAddress" VARCHAR(500),
    "wechatId" VARCHAR(100),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "student_details_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student_tags" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "tag" VARCHAR(100) NOT NULL,
    "tagType" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "student_tags_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student_modify_requests" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "name" VARCHAR(100),
    "originName" VARCHAR(100),
    "mobile" VARCHAR(20),
    "originMobile" VARCHAR(20),
    "type" INTEGER NOT NULL DEFAULT 1,
    "status" INTEGER NOT NULL DEFAULT 1,
    "checkerId" TEXT,
    "checkTime" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "student_modify_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student_faces" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "faceData" TEXT,
    "faceId" VARCHAR(200),
    "status" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "student_faces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "course_categories" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "parentId" TEXT,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "status" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "course_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "courses" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "categoryId" TEXT NOT NULL,
    "seasonTag" VARCHAR(50),
    "description" TEXT,
    "picUrl" VARCHAR(500),
    "status" INTEGER NOT NULL DEFAULT 1,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "courses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "course_skus" (
    "id" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "name" VARCHAR(200),
    "price" INTEGER NOT NULL,
    "period" INTEGER NOT NULL,
    "status" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "course_skus_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orders" (
    "id" TEXT NOT NULL,
    "no" VARCHAR(50) NOT NULL,
    "status" INTEGER NOT NULL DEFAULT 0,
    "studentId" TEXT NOT NULL,
    "leadId" TEXT,
    "campusId" TEXT NOT NULL,
    "sellerId" TEXT,
    "totalPrice" INTEGER NOT NULL DEFAULT 0,
    "discountPrice" INTEGER NOT NULL DEFAULT 0,
    "adjustPrice" INTEGER NOT NULL DEFAULT 0,
    "walletPrice" INTEGER NOT NULL DEFAULT 0,
    "payPrice" INTEGER NOT NULL DEFAULT 0,
    "achievementStatus" VARCHAR(50),
    "payTime" TIMESTAMP(3),
    "deliverTime" TIMESTAMP(3),
    "remark" TEXT,
    "createdById" VARCHAR(100),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_items" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "skuId" TEXT NOT NULL,
    "courseName" VARCHAR(200) NOT NULL,
    "skuName" VARCHAR(200),
    "period" INTEGER NOT NULL,
    "seasonTag" VARCHAR(50),
    "originalPrice" INTEGER NOT NULL DEFAULT 0,
    "combinationPrice" INTEGER NOT NULL DEFAULT 0,
    "couponPrice" INTEGER NOT NULL DEFAULT 0,
    "promotionCodePrice" INTEGER NOT NULL DEFAULT 0,
    "adjustPrice" INTEGER NOT NULL DEFAULT 0,
    "payPrice" INTEGER NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "order_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agreements" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "agreementNo" VARCHAR(50) NOT NULL,
    "status" INTEGER NOT NULL DEFAULT 0,
    "studentName" VARCHAR(100),
    "parentName" VARCHAR(100),
    "parentIdNo" VARCHAR(50),
    "parentMobile" VARCHAR(20),
    "courseName" VARCHAR(200),
    "totalPeriod" INTEGER,
    "totalAmount" INTEGER,
    "signatureUrl" VARCHAR(500),
    "formDataJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agreements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "discount_logs" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "discountType" INTEGER NOT NULL,
    "discountName" VARCHAR(200),
    "discountId" TEXT,
    "beforePrice" INTEGER NOT NULL,
    "discountPrice" INTEGER NOT NULL,
    "afterPrice" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "discount_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" TEXT NOT NULL,
    "no" VARCHAR(50) NOT NULL,
    "orderId" TEXT NOT NULL,
    "price" INTEGER NOT NULL,
    "status" INTEGER NOT NULL DEFAULT 0,
    "channelCode" VARCHAR(50),
    "channelOrderNo" VARCHAR(100),
    "successTime" TIMESTAMP(3),
    "expireTime" TIMESTAMP(3),
    "appId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refunds" (
    "id" TEXT NOT NULL,
    "no" VARCHAR(50) NOT NULL,
    "paymentId" TEXT NOT NULL,
    "refundPrice" INTEGER NOT NULL,
    "reason" VARCHAR(500),
    "status" INTEGER NOT NULL DEFAULT 0,
    "successTime" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "refunds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_apps" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "status" INTEGER NOT NULL DEFAULT 0,
    "orderNotifyUrl" VARCHAR(500),
    "refundNotifyUrl" VARCHAR(500),
    "channelCodes" JSONB,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_apps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campus_payment_apps" (
    "id" TEXT NOT NULL,
    "campusId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "config" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "campus_payment_apps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pay_notifications" (
    "id" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "type" INTEGER NOT NULL,
    "dataId" TEXT NOT NULL,
    "status" INTEGER NOT NULL DEFAULT 0,
    "paymentId" TEXT,
    "merchantOrderId" TEXT,
    "notifyUrl" VARCHAR(500),
    "notifyTimes" INTEGER NOT NULL DEFAULT 0,
    "maxNotifyTimes" INTEGER NOT NULL DEFAULT 9,
    "nextNotifyTime" TIMESTAMP(3),
    "lastExecuteTime" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pay_notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wallets" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "campusId" TEXT,
    "balance" INTEGER NOT NULL DEFAULT 0,
    "totalExpense" INTEGER NOT NULL DEFAULT 0,
    "totalRecharge" INTEGER NOT NULL DEFAULT 0,
    "freezePrice" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wallets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supervise_pays" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "campusId" TEXT,
    "orderNo" VARCHAR(50) NOT NULL,
    "paymentNo" VARCHAR(100),
    "payTime" TIMESTAMP(3),
    "payPrice" INTEGER NOT NULL,
    "platform" VARCHAR(50),
    "platformName" VARCHAR(200),
    "imageList" JSONB,
    "sellerId" TEXT,
    "sellerName" VARCHAR(100),
    "checkStatus" INTEGER NOT NULL DEFAULT 1,
    "checker" VARCHAR(100),
    "checkComments" TEXT,
    "checkTime" TIMESTAMP(3),
    "content" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "supervise_pays_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reconciliation_records" (
    "id" TEXT NOT NULL,
    "tradeNo" VARCHAR(100) NOT NULL,
    "orderNo" VARCHAR(100) NOT NULL,
    "bizType" VARCHAR(20) NOT NULL,
    "productName" VARCHAR(200),
    "totalAmount" INTEGER NOT NULL DEFAULT 0,
    "receivedAmount" INTEGER NOT NULL DEFAULT 0,
    "fee" INTEGER NOT NULL DEFAULT 0,
    "alipayDiscount" INTEGER NOT NULL DEFAULT 0,
    "merchantDiscount" INTEGER NOT NULL DEFAULT 0,
    "channel" VARCHAR(20) NOT NULL,
    "payChannel" INTEGER,
    "payChannelName" VARCHAR(100),
    "orderCreateTime" TIMESTAMP(3),
    "finishTime" TIMESTAMP(3),
    "payAccount" VARCHAR(200),
    "note" TEXT,
    "rawData" JSONB,
    "hidden" BOOLEAN NOT NULL DEFAULT false,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reconciliation_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "classrooms" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "campusId" TEXT NOT NULL,
    "maxStudent" INTEGER NOT NULL DEFAULT 0,
    "maxStudentChild" INTEGER NOT NULL DEFAULT 0,
    "maxOccupancy" INTEGER NOT NULL DEFAULT 0,
    "status" INTEGER NOT NULL DEFAULT 1,
    "type" INTEGER,
    "alias" VARCHAR(100),
    "sort" INTEGER NOT NULL DEFAULT 0,
    "proportion" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "classrooms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "classes" (
    "id" TEXT NOT NULL,
    "no" VARCHAR(50) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "campusId" TEXT NOT NULL,
    "courseId" TEXT,
    "categoryId" TEXT,
    "classroomId" TEXT,
    "seasonTag" VARCHAR(50),
    "level" VARCHAR(50),
    "subCategory" VARCHAR(50),
    "deduct" INTEGER NOT NULL DEFAULT 1,
    "benefit" DOUBLE PRECISION,
    "status" INTEGER NOT NULL DEFAULT 1,
    "maxStudent" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "classes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "class_teachers" (
    "id" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" INTEGER NOT NULL DEFAULT 1,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "class_teachers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "class_tags" (
    "id" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "tag" VARCHAR(100) NOT NULL,
    "tagType" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "class_tags_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "schedule_templates" (
    "id" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "type" INTEGER,
    "courseId" TEXT,
    "dayOfWeek" INTEGER NOT NULL,
    "startTime" VARCHAR(5) NOT NULL,
    "endTime" VARCHAR(5) NOT NULL,
    "intervalTimes" INTEGER NOT NULL DEFAULT 1,
    "teacherId" TEXT,
    "assistantId" TEXT,
    "classroomId" TEXT,
    "subjectId" TEXT,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "schedule_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "schedules" (
    "id" TEXT NOT NULL,
    "no" VARCHAR(50) NOT NULL,
    "classId" TEXT NOT NULL,
    "campusId" TEXT NOT NULL,
    "scheduleDate" DATE NOT NULL,
    "startTime" VARCHAR(5) NOT NULL,
    "endTime" VARCHAR(5) NOT NULL,
    "teacherId" TEXT,
    "assistantId" TEXT,
    "classroomId" TEXT,
    "deduct" INTEGER NOT NULL DEFAULT 1,
    "totalPeriod" INTEGER NOT NULL DEFAULT 0,
    "status" INTEGER NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendances" (
    "id" TEXT NOT NULL,
    "no" VARCHAR(50) NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "status" INTEGER NOT NULL DEFAULT 0,
    "deduct" INTEGER NOT NULL DEFAULT 0,
    "snapPeriodRemains" INTEGER,
    "snapTuitionRemains" INTEGER,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attendances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "remedials" (
    "id" TEXT NOT NULL,
    "attendanceId" TEXT,
    "scheduleId" TEXT,
    "studentId" TEXT NOT NULL,
    "remedialType" INTEGER NOT NULL,
    "status" INTEGER NOT NULL DEFAULT 0,
    "remedialDate" DATE,
    "startTime" VARCHAR(5),
    "endTime" VARCHAR(5),
    "classroomId" TEXT,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "remedials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "homeworks" (
    "id" TEXT NOT NULL,
    "scheduleId" TEXT,
    "classId" TEXT NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "content" TEXT,
    "expiryDate" DATE,
    "status" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "homeworks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "homework_students" (
    "id" TEXT NOT NULL,
    "homeworkId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "submitted" BOOLEAN NOT NULL DEFAULT false,
    "content" TEXT,
    "score" INTEGER,
    "feedback" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "homework_students_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "class_hours" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "campusId" TEXT NOT NULL,
    "leadId" TEXT,
    "orderId" TEXT,
    "courseId" TEXT,
    "rootCategoryId" TEXT,
    "seasonTag" VARCHAR(50),
    "courseTag" VARCHAR(50),
    "periodType" INTEGER NOT NULL DEFAULT 1,
    "period" INTEGER NOT NULL DEFAULT 0,
    "periodRemains" INTEGER NOT NULL DEFAULT 0,
    "tuition" INTEGER NOT NULL DEFAULT 0,
    "tuitionRemains" INTEGER NOT NULL DEFAULT 0,
    "unitPrice" INTEGER NOT NULL DEFAULT 0,
    "deprecated" BOOLEAN NOT NULL DEFAULT false,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "class_hours_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "class_hour_adjusts" (
    "id" TEXT NOT NULL,
    "no" VARCHAR(50) NOT NULL,
    "studentId" TEXT NOT NULL,
    "classHourId" TEXT,
    "orderId" TEXT,
    "campusId" TEXT NOT NULL,
    "adjustType" "AdjustType" NOT NULL,
    "operatePeriod" INTEGER NOT NULL DEFAULT 0,
    "operateTuition" INTEGER NOT NULL DEFAULT 0,
    "status" INTEGER NOT NULL DEFAULT 1,
    "checkerId" TEXT,
    "checkTime" TIMESTAMP(3),
    "checkComment" TEXT,
    "pairedAdjustId" TEXT,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "class_hour_adjusts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "class_hour_ledger" (
    "id" TEXT NOT NULL,
    "classHourId" TEXT NOT NULL,
    "entryType" "LedgerEntryType" NOT NULL,
    "delta" INTEGER NOT NULL,
    "balanceAfter" INTEGER NOT NULL,
    "sourceType" VARCHAR(50) NOT NULL,
    "sourceId" VARCHAR(100) NOT NULL,
    "description" VARCHAR(500),
    "operatorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "class_hour_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "combinations" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "campusId" TEXT,
    "status" INTEGER NOT NULL DEFAULT 1,
    "allowParallel" BOOLEAN NOT NULL DEFAULT false,
    "startTime" TIMESTAMP(3),
    "endTime" TIMESTAMP(3),
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "combinations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "combination_skus" (
    "id" TEXT NOT NULL,
    "combinationId" TEXT NOT NULL,
    "skuId" TEXT NOT NULL,
    "combinationPrice" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "combination_skus_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coupon_templates" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "campusId" TEXT,
    "lifespanType" INTEGER NOT NULL,
    "startDate" TIMESTAMP(3),
    "endDate" TIMESTAMP(3),
    "lifespanDays" INTEGER,
    "concessionType" INTEGER NOT NULL,
    "allowParallel" BOOLEAN NOT NULL DEFAULT false,
    "fullAmount" INTEGER NOT NULL DEFAULT 0,
    "fullPeriod" INTEGER NOT NULL DEFAULT 0,
    "deductAmount" INTEGER NOT NULL DEFAULT 0,
    "discount" DOUBLE PRECISION,
    "commonUse" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "coupon_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coupon_plans" (
    "id" TEXT NOT NULL,
    "templateId" TEXT,
    "name" VARCHAR(200) NOT NULL,
    "campusId" TEXT,
    "studentList" JSONB,
    "studentCount" INTEGER NOT NULL DEFAULT 0,
    "count" INTEGER NOT NULL DEFAULT 1,
    "content" TEXT,
    "status" INTEGER NOT NULL DEFAULT 1,
    "checkerId" TEXT,
    "checker" VARCHAR(100),
    "checkerComment" TEXT,
    "concessionType" INTEGER,
    "fullAmount" INTEGER,
    "deductAmount" INTEGER,
    "discount" DOUBLE PRECISION,
    "endDate" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "coupon_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coupons" (
    "id" TEXT NOT NULL,
    "templateId" TEXT,
    "name" VARCHAR(200) NOT NULL,
    "studentId" TEXT NOT NULL,
    "campusId" TEXT,
    "status" INTEGER NOT NULL DEFAULT 1,
    "startDate" TIMESTAMP(3),
    "endDate" TIMESTAMP(3),
    "concessionType" INTEGER,
    "allowParallel" BOOLEAN NOT NULL DEFAULT false,
    "fullAmount" INTEGER NOT NULL DEFAULT 0,
    "deductAmount" INTEGER NOT NULL DEFAULT 0,
    "discount" DOUBLE PRECISION,
    "orderId" TEXT,
    "beforePrice" INTEGER,
    "discountPrice" INTEGER,
    "sellerName" VARCHAR(100),
    "dealTime" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "coupons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promotion_codes" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "batchId" VARCHAR(50) NOT NULL,
    "managerId" TEXT,
    "campusId" TEXT,
    "concessionType" INTEGER NOT NULL DEFAULT 1,
    "fullAmount" INTEGER NOT NULL DEFAULT 0,
    "deductAmount" INTEGER NOT NULL DEFAULT 0,
    "discount" DOUBLE PRECISION,
    "endDate" TIMESTAMP(3),
    "status" INTEGER NOT NULL DEFAULT 1,
    "orderId" TEXT,
    "studentId" TEXT,
    "sellerId" TEXT,
    "sellerName" VARCHAR(100),
    "beforePrice" INTEGER,
    "discountPrice" INTEGER,
    "dealTime" TIMESTAMP(3),
    "content" TEXT,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "promotion_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_users" (
    "id" TEXT NOT NULL,
    "mobile" VARCHAR(20),
    "nickname" VARCHAR(100),
    "name" VARCHAR(100),
    "avatar" VARCHAR(500),
    "sex" INTEGER,
    "email" VARCHAR(200),
    "idNo" VARCHAR(50),
    "birthday" TIMESTAMP(3),
    "status" INTEGER NOT NULL DEFAULT 1,
    "areaId" VARCHAR(50),
    "areaName" VARCHAR(200),
    "mark" TEXT,
    "tagIds" JSONB,
    "tagNames" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "member_users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "badge_records" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "classId" TEXT,
    "scheduleId" TEXT,
    "categoryId" TEXT,
    "categoryName" VARCHAR(200),
    "name" VARCHAR(200) NOT NULL,
    "label" VARCHAR(100),
    "description" TEXT,
    "customText" TEXT,
    "image" VARCHAR(500),
    "poster" VARCHAR(500),
    "thumbnail" VARCHAR(500),
    "teacherId" TEXT,
    "teacherName" VARCHAR(100),
    "status" INTEGER NOT NULL DEFAULT 1,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "badge_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_rules" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "campusId" TEXT,
    "general" BOOLEAN NOT NULL DEFAULT false,
    "auditProcessType" INTEGER NOT NULL,
    "deprecated" BOOLEAN NOT NULL DEFAULT false,
    "expression" JSONB NOT NULL,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "audit_rules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_username_key" ON "users"("username");

-- CreateIndex
CREATE UNIQUE INDEX "roles_name_key" ON "roles"("name");

-- CreateIndex
CREATE UNIQUE INDEX "roles_code_key" ON "roles"("code");

-- CreateIndex
CREATE UNIQUE INDEX "user_roles_userId_roleId_key" ON "user_roles"("userId", "roleId");

-- CreateIndex
CREATE UNIQUE INDEX "user_campuses_userId_campusId_key" ON "user_campuses"("userId", "campusId");

-- CreateIndex
CREATE INDEX "dictionaries_dictType_idx" ON "dictionaries"("dictType");

-- CreateIndex
CREATE UNIQUE INDEX "leads_studentId_key" ON "leads"("studentId");

-- CreateIndex
CREATE INDEX "leads_campusId_idx" ON "leads"("campusId");

-- CreateIndex
CREATE INDEX "leads_salesUserId_idx" ON "leads"("salesUserId");

-- CreateIndex
CREATE INDEX "leads_followUpProgress_idx" ON "leads"("followUpProgress");

-- CreateIndex
CREATE INDEX "follow_ups_studentId_idx" ON "follow_ups"("studentId");

-- CreateIndex
CREATE INDEX "follow_ups_campusId_idx" ON "follow_ups"("campusId");

-- CreateIndex
CREATE INDEX "follow_ups_leadId_idx" ON "follow_ups"("leadId");

-- CreateIndex
CREATE INDEX "visits_studentId_idx" ON "visits"("studentId");

-- CreateIndex
CREATE INDEX "visits_campusId_idx" ON "visits"("campusId");

-- CreateIndex
CREATE INDEX "referrals_leadId_idx" ON "referrals"("leadId");

-- CreateIndex
CREATE INDEX "students_mobile_idx" ON "students"("mobile");

-- CreateIndex
CREATE INDEX "students_campusId_idx" ON "students"("campusId");

-- CreateIndex
CREATE INDEX "students_name_idx" ON "students"("name");

-- CreateIndex
CREATE UNIQUE INDEX "student_details_studentId_key" ON "student_details"("studentId");

-- CreateIndex
CREATE INDEX "student_tags_studentId_idx" ON "student_tags"("studentId");

-- CreateIndex
CREATE INDEX "student_modify_requests_studentId_idx" ON "student_modify_requests"("studentId");

-- CreateIndex
CREATE UNIQUE INDEX "student_faces_studentId_key" ON "student_faces"("studentId");

-- CreateIndex
CREATE INDEX "courses_categoryId_idx" ON "courses"("categoryId");

-- CreateIndex
CREATE INDEX "course_skus_courseId_idx" ON "course_skus"("courseId");

-- CreateIndex
CREATE UNIQUE INDEX "orders_no_key" ON "orders"("no");

-- CreateIndex
CREATE INDEX "orders_campusId_idx" ON "orders"("campusId");

-- CreateIndex
CREATE INDEX "orders_studentId_idx" ON "orders"("studentId");

-- CreateIndex
CREATE INDEX "orders_status_idx" ON "orders"("status");

-- CreateIndex
CREATE INDEX "orders_no_idx" ON "orders"("no");

-- CreateIndex
CREATE INDEX "order_items_orderId_idx" ON "order_items"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "agreements_agreementNo_key" ON "agreements"("agreementNo");

-- CreateIndex
CREATE INDEX "agreements_orderId_idx" ON "agreements"("orderId");

-- CreateIndex
CREATE INDEX "discount_logs_orderId_idx" ON "discount_logs"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "payments_no_key" ON "payments"("no");

-- CreateIndex
CREATE UNIQUE INDEX "payments_orderId_key" ON "payments"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "refunds_no_key" ON "refunds"("no");

-- CreateIndex
CREATE INDEX "refunds_paymentId_idx" ON "refunds"("paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "campus_payment_apps_campusId_appId_key" ON "campus_payment_apps"("campusId", "appId");

-- CreateIndex
CREATE INDEX "pay_notifications_appId_idx" ON "pay_notifications"("appId");

-- CreateIndex
CREATE INDEX "pay_notifications_dataId_idx" ON "pay_notifications"("dataId");

-- CreateIndex
CREATE UNIQUE INDEX "wallets_studentId_key" ON "wallets"("studentId");

-- CreateIndex
CREATE INDEX "supervise_pays_orderId_idx" ON "supervise_pays"("orderId");

-- CreateIndex
CREATE INDEX "reconciliation_records_tradeNo_idx" ON "reconciliation_records"("tradeNo");

-- CreateIndex
CREATE INDEX "reconciliation_records_orderNo_idx" ON "reconciliation_records"("orderNo");

-- CreateIndex
CREATE INDEX "classrooms_campusId_idx" ON "classrooms"("campusId");

-- CreateIndex
CREATE UNIQUE INDEX "classes_no_key" ON "classes"("no");

-- CreateIndex
CREATE INDEX "classes_campusId_idx" ON "classes"("campusId");

-- CreateIndex
CREATE INDEX "classes_courseId_idx" ON "classes"("courseId");

-- CreateIndex
CREATE UNIQUE INDEX "class_teachers_classId_userId_key" ON "class_teachers"("classId", "userId");

-- CreateIndex
CREATE INDEX "class_tags_classId_idx" ON "class_tags"("classId");

-- CreateIndex
CREATE INDEX "schedule_templates_classId_idx" ON "schedule_templates"("classId");

-- CreateIndex
CREATE UNIQUE INDEX "schedules_no_key" ON "schedules"("no");

-- CreateIndex
CREATE INDEX "schedules_classId_idx" ON "schedules"("classId");

-- CreateIndex
CREATE INDEX "schedules_campusId_idx" ON "schedules"("campusId");

-- CreateIndex
CREATE INDEX "schedules_scheduleDate_idx" ON "schedules"("scheduleDate");

-- CreateIndex
CREATE INDEX "schedules_teacherId_idx" ON "schedules"("teacherId");

-- CreateIndex
CREATE UNIQUE INDEX "attendances_no_key" ON "attendances"("no");

-- CreateIndex
CREATE INDEX "attendances_scheduleId_idx" ON "attendances"("scheduleId");

-- CreateIndex
CREATE INDEX "attendances_studentId_idx" ON "attendances"("studentId");

-- CreateIndex
CREATE INDEX "remedials_studentId_idx" ON "remedials"("studentId");

-- CreateIndex
CREATE INDEX "remedials_scheduleId_idx" ON "remedials"("scheduleId");

-- CreateIndex
CREATE INDEX "homeworks_classId_idx" ON "homeworks"("classId");

-- CreateIndex
CREATE INDEX "homeworks_scheduleId_idx" ON "homeworks"("scheduleId");

-- CreateIndex
CREATE UNIQUE INDEX "homework_students_homeworkId_studentId_key" ON "homework_students"("homeworkId", "studentId");

-- CreateIndex
CREATE INDEX "class_hours_studentId_idx" ON "class_hours"("studentId");

-- CreateIndex
CREATE INDEX "class_hours_campusId_idx" ON "class_hours"("campusId");

-- CreateIndex
CREATE INDEX "class_hours_orderId_idx" ON "class_hours"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "class_hour_adjusts_no_key" ON "class_hour_adjusts"("no");

-- CreateIndex
CREATE INDEX "class_hour_adjusts_studentId_idx" ON "class_hour_adjusts"("studentId");

-- CreateIndex
CREATE INDEX "class_hour_adjusts_classHourId_idx" ON "class_hour_adjusts"("classHourId");

-- CreateIndex
CREATE INDEX "class_hour_adjusts_campusId_idx" ON "class_hour_adjusts"("campusId");

-- CreateIndex
CREATE INDEX "class_hour_ledger_classHourId_idx" ON "class_hour_ledger"("classHourId");

-- CreateIndex
CREATE INDEX "class_hour_ledger_sourceType_sourceId_idx" ON "class_hour_ledger"("sourceType", "sourceId");

-- CreateIndex
CREATE INDEX "class_hour_ledger_createdAt_idx" ON "class_hour_ledger"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "combination_skus_combinationId_skuId_key" ON "combination_skus"("combinationId", "skuId");

-- CreateIndex
CREATE INDEX "coupons_studentId_idx" ON "coupons"("studentId");

-- CreateIndex
CREATE INDEX "coupons_status_idx" ON "coupons"("status");

-- CreateIndex
CREATE UNIQUE INDEX "promotion_codes_code_key" ON "promotion_codes"("code");

-- CreateIndex
CREATE INDEX "promotion_codes_code_idx" ON "promotion_codes"("code");

-- CreateIndex
CREATE INDEX "promotion_codes_batchId_idx" ON "promotion_codes"("batchId");

-- CreateIndex
CREATE INDEX "promotion_codes_status_idx" ON "promotion_codes"("status");

-- CreateIndex
CREATE INDEX "badge_records_studentId_idx" ON "badge_records"("studentId");

-- AddForeignKey
ALTER TABLE "campuses" ADD CONSTRAINT "campuses_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "campuses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "campuses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_campuses" ADD CONSTRAINT "user_campuses_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_campuses" ADD CONSTRAINT "user_campuses_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "campuses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_salesUserId_fkey" FOREIGN KEY ("salesUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_telemarketingUserId_fkey" FOREIGN KEY ("telemarketingUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_marketerUserId_fkey" FOREIGN KEY ("marketerUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "follow_ups" ADD CONSTRAINT "follow_ups_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "follow_ups" ADD CONSTRAINT "follow_ups_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "leads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "follow_ups" ADD CONSTRAINT "follow_ups_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "follow_ups" ADD CONSTRAINT "follow_ups_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visits" ADD CONSTRAINT "visits_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visits" ADD CONSTRAINT "visits_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "leads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visits" ADD CONSTRAINT "visits_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visits" ADD CONSTRAINT "visits_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_referrerStudentId_fkey" FOREIGN KEY ("referrerStudentId") REFERENCES "students"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "students" ADD CONSTRAINT "students_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "campuses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "students" ADD CONSTRAINT "students_memberUserId_fkey" FOREIGN KEY ("memberUserId") REFERENCES "member_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_details" ADD CONSTRAINT "student_details_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_tags" ADD CONSTRAINT "student_tags_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_modify_requests" ADD CONSTRAINT "student_modify_requests_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_modify_requests" ADD CONSTRAINT "student_modify_requests_checkerId_fkey" FOREIGN KEY ("checkerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_faces" ADD CONSTRAINT "student_faces_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_categories" ADD CONSTRAINT "course_categories_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "course_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "courses" ADD CONSTRAINT "courses_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "course_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_skus" ADD CONSTRAINT "course_skus_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "leads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_sellerId_fkey" FOREIGN KEY ("sellerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_skuId_fkey" FOREIGN KEY ("skuId") REFERENCES "course_skus"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agreements" ADD CONSTRAINT "agreements_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discount_logs" ADD CONSTRAINT "discount_logs_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_appId_fkey" FOREIGN KEY ("appId") REFERENCES "payment_apps"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campus_payment_apps" ADD CONSTRAINT "campus_payment_apps_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campus_payment_apps" ADD CONSTRAINT "campus_payment_apps_appId_fkey" FOREIGN KEY ("appId") REFERENCES "payment_apps"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_notifications" ADD CONSTRAINT "pay_notifications_appId_fkey" FOREIGN KEY ("appId") REFERENCES "payment_apps"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_notifications" ADD CONSTRAINT "pay_notifications_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallets" ADD CONSTRAINT "wallets_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallets" ADD CONSTRAINT "wallets_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "campuses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supervise_pays" ADD CONSTRAINT "supervise_pays_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supervise_pays" ADD CONSTRAINT "supervise_pays_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "campuses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "classrooms" ADD CONSTRAINT "classrooms_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "classes" ADD CONSTRAINT "classes_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "classes" ADD CONSTRAINT "classes_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "classes" ADD CONSTRAINT "classes_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "course_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "classes" ADD CONSTRAINT "classes_classroomId_fkey" FOREIGN KEY ("classroomId") REFERENCES "classrooms"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_teachers" ADD CONSTRAINT "class_teachers_classId_fkey" FOREIGN KEY ("classId") REFERENCES "classes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_teachers" ADD CONSTRAINT "class_teachers_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_tags" ADD CONSTRAINT "class_tags_classId_fkey" FOREIGN KEY ("classId") REFERENCES "classes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_templates" ADD CONSTRAINT "schedule_templates_classId_fkey" FOREIGN KEY ("classId") REFERENCES "classes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_templates" ADD CONSTRAINT "schedule_templates_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_templates" ADD CONSTRAINT "schedule_templates_assistantId_fkey" FOREIGN KEY ("assistantId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_classId_fkey" FOREIGN KEY ("classId") REFERENCES "classes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_assistantId_fkey" FOREIGN KEY ("assistantId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_classroomId_fkey" FOREIGN KEY ("classroomId") REFERENCES "classrooms"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendances" ADD CONSTRAINT "attendances_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "schedules"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendances" ADD CONSTRAINT "attendances_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "remedials" ADD CONSTRAINT "remedials_attendanceId_fkey" FOREIGN KEY ("attendanceId") REFERENCES "attendances"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "remedials" ADD CONSTRAINT "remedials_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "schedules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "remedials" ADD CONSTRAINT "remedials_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "homeworks" ADD CONSTRAINT "homeworks_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "schedules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "homeworks" ADD CONSTRAINT "homeworks_classId_fkey" FOREIGN KEY ("classId") REFERENCES "classes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "homework_students" ADD CONSTRAINT "homework_students_homeworkId_fkey" FOREIGN KEY ("homeworkId") REFERENCES "homeworks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "homework_students" ADD CONSTRAINT "homework_students_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_hours" ADD CONSTRAINT "class_hours_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_hours" ADD CONSTRAINT "class_hours_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_hours" ADD CONSTRAINT "class_hours_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "leads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_hours" ADD CONSTRAINT "class_hours_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_hours" ADD CONSTRAINT "class_hours_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_hours" ADD CONSTRAINT "class_hours_rootCategoryId_fkey" FOREIGN KEY ("rootCategoryId") REFERENCES "course_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_hour_adjusts" ADD CONSTRAINT "class_hour_adjusts_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_hour_adjusts" ADD CONSTRAINT "class_hour_adjusts_classHourId_fkey" FOREIGN KEY ("classHourId") REFERENCES "class_hours"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_hour_adjusts" ADD CONSTRAINT "class_hour_adjusts_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_hour_adjusts" ADD CONSTRAINT "class_hour_adjusts_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_hour_adjusts" ADD CONSTRAINT "class_hour_adjusts_checkerId_fkey" FOREIGN KEY ("checkerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_hour_ledger" ADD CONSTRAINT "class_hour_ledger_classHourId_fkey" FOREIGN KEY ("classHourId") REFERENCES "class_hours"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "combinations" ADD CONSTRAINT "combinations_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "campuses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "combination_skus" ADD CONSTRAINT "combination_skus_combinationId_fkey" FOREIGN KEY ("combinationId") REFERENCES "combinations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "combination_skus" ADD CONSTRAINT "combination_skus_skuId_fkey" FOREIGN KEY ("skuId") REFERENCES "course_skus"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_templates" ADD CONSTRAINT "coupon_templates_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "campuses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_plans" ADD CONSTRAINT "coupon_plans_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "coupon_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "coupon_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "campuses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_codes" ADD CONSTRAINT "promotion_codes_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_codes" ADD CONSTRAINT "promotion_codes_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "campuses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_codes" ADD CONSTRAINT "promotion_codes_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "badge_records" ADD CONSTRAINT "badge_records_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "badge_records" ADD CONSTRAINT "badge_records_classId_fkey" FOREIGN KEY ("classId") REFERENCES "classes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "badge_records" ADD CONSTRAINT "badge_records_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "schedules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "badge_records" ADD CONSTRAINT "badge_records_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
