-- AlterTable: 订单项增加优惠政策减免字段
ALTER TABLE "order_items" ADD COLUMN "discountPolicyPrice" INTEGER NOT NULL DEFAULT 0;
