import { MeiliSearch } from "meilisearch";

/** Meilisearch 客户端单例 */
export const meili = new MeiliSearch({
  host: process.env.MEILI_URL || "http://localhost:7700",
  apiKey: process.env.MEILI_MASTER_KEY || "ems_meili_dev_key",
});

/** 索引名称常量 */
export const INDEXES = {
  STUDENTS: "students",
  LEADS: "leads",
  ORDERS: "orders",
  CLASSES: "classes",
  AGREEMENTS: "agreements",
  USERS: "users",
  REFUNDS: "refunds",
  DISCOUNT_POLICIES: "discount_policies",
  COURSE_SKUS: "course_skus",
  RECONCILIATIONS: "reconciliations",
} as const;
