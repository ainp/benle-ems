import { MeiliSearch } from "meilisearch";
import { env } from "@/lib/env";

/** Meilisearch 客户端单例（env 强校验保证非空） */
export const meili = new MeiliSearch({
  host: env.MEILI_URL,
  apiKey: env.MEILI_MASTER_KEY,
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
