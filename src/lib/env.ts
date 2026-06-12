/**
 * 启动期环境变量强校验（INSTRUCTIONS §6.2 + lessons #76）
 *
 * - Node runtime：module load 即 zod 校验全字段；必填缺失立即 throw
 * - Prod 额外强校验：支付/七牛等关键字段为空时 throw（dev 可空走 mock）
 * - Edge/Client runtime：访问任何字段都 throw（防止意外把 secret 编译进 client bundle）
 *
 * 使用方式：
 *   import { env } from "@/lib/env";
 *   const key = env.QINIU_ACCESS_KEY; // 类型安全 + 启动期已验证
 */
import { z } from "zod";

const isNodeRuntime =
  process.env.NEXT_RUNTIME === "nodejs" ||
  (!process.env.NEXT_RUNTIME && typeof window === "undefined");

const trueFalse = z.enum(["true", "false"]);

const schema = z.object({
  // ---- 运行时 ----
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  NEXT_RUNTIME: z.string().optional(),

  // ---- 数据库 / Auth / 搜索 / 队列（必填，缺则 crash）----
  // DATABASE_URL：业务运行时连接，走非 superuser ems_app（NOSUPERUSER NOBYPASSRLS）
  //   RLS policy 对其真正生效，是 M2.6 阶段 7 根治 lessons #209 的核心
  DATABASE_URL: z.string().url("DATABASE_URL 必须是有效 URL（业务运行时连接，应走 ems_app 非 superuser）"),
  // DIRECT_URL：DDL/migration/reset/shadow/seed 连接，走 superuser ems(_prod)
  //   prisma migrate deploy|reset|diff、shadow DB drift check、seed 显式 datasourceUrl 覆盖
  //   缺失会被 schema.prisma 的 directUrl 引用 throw（启动期 + 部署期双层校验）
  DIRECT_URL: z.string().url("DIRECT_URL 必须是有效 URL（DDL 连接，应走 ems/ems_prod superuser）"),
  // EMS_APP_DB_PASSWORD：ems_app role 的 LOGIN 密码（dev 明文 / prod sops 加密）
  //   由 deploy.sh `set-ems-app-password` 子命令幂等注入到 PG（ALTER ROLE PASSWORD）
  //   不进 migration 文件避免 Git 泄露
  EMS_APP_DB_PASSWORD: z.string().min(8, "EMS_APP_DB_PASSWORD 至少 8 字符（dev 用 ems_app_dev_2026；prod openssl rand -base64 32）"),
  AUTH_SECRET: z.string().min(16, "AUTH_SECRET 至少 16 字符（openssl rand -base64 32）"),
  AUTH_URL: z.string().url(),
  MEILI_MASTER_KEY: z.string().min(8),
  MEILI_URL: z.string().url(),

  // ---- Redis（可选：缺失时 BullMQ 跳过启动，详见 instrumentation.ts）----
  REDIS_URL: z.string().url().optional(),

  // ---- Chromium / PDF ----
  CHROMIUM_TOKEN: z.string().min(16, "CHROMIUM_TOKEN 至少 16 字符"),
  CHROMIUM_WS_ENDPOINT: z.string().default("ws://chromium-claude:3000"),

  // ---- RLS ----
  ENABLE_RLS: trueFalse.default("true"),

  // ---- 微信服务号 / 小程序（dev 可空，prod 强校验在 schema 外）----
  WECHAT_APP_ID: z.string().default(""),
  WECHAT_APP_SECRET: z.string().default(""),
  WECHAT_TOKEN: z.string().default(""),
  WECHAT_ENCODING_AES_KEY: z.string().default(""),
  WECHAT_MINI_APP_ID: z.string().default(""),
  WECHAT_MINI_APP_SECRET: z.string().default(""),

  // ---- 微信模板（全可选；缺失时 wechat-notification 优雅跳过推送）----
  WECHAT_APPROVAL_TEMPLATE_ID: z.string().default(""),
  WECHAT_APPROVAL_RESULT_TEMPLATE_ID: z.string().default(""),
  WECHAT_ATTENDANCE_TEMPLATE_ID: z.string().default(""),
  WECHAT_REMEDIAL_ARRANGE_TEMPLATE_ID: z.string().default(""),
  WECHAT_REMEDIAL_COMPLETE_TEMPLATE_ID: z.string().default(""),
  WECHAT_LOW_BALANCE_TEMPLATE_ID: z.string().default(""),
  WECHAT_HOMEWORK_ASSIGN_TEMPLATE_ID: z.string().default(""),
  WECHAT_HOMEWORK_SUBMIT_TEMPLATE_ID: z.string().default(""),
  WECHAT_HOMEWORK_GRADE_TEMPLATE_ID: z.string().default(""),
  WECHAT_ORDER_CANCEL_TEMPLATE_ID: z.string().default(""),
  WECHAT_USER_TRANSFER_TEMPLATE_ID: z.string().default(""),

  // ---- 微信订单取消模板字段名映射 ----
  WECHAT_ORDER_CANCEL_FIELD_STUDENT: z.string().default("thing1"),
  WECHAT_ORDER_CANCEL_FIELD_COURSE: z.string().default("thing2"),
  WECHAT_ORDER_CANCEL_FIELD_AMOUNT: z.string().default("amount1"),
  WECHAT_ORDER_CANCEL_FIELD_REASON: z.string().default("const1"),
  WECHAT_ORDER_CANCEL_FIELD_ORDER_NO: z.string().default("character_string1"),

  // ---- 微信支付（dev 走 mock，prod 强校验在 schema 外）----
  WECHAT_PAY_MCH_ID: z.string().default(""),
  WECHAT_PAY_API_KEY_V3: z.string().default(""),
  WECHAT_PAY_SERIAL_NO: z.string().default(""),
  WECHAT_PAY_PRIVATE_KEY_PATH: z.string().default("/app/certs/apiclient_key.pem"),
  WECHAT_PAY_NOTIFY_URL: z.string().default(""),

  // ---- 支付宝当面付（dev 走 mock）----
  ALIPAY_APP_ID: z.string().default(""),
  ALIPAY_PRIVATE_KEY: z.string().default(""),
  ALIPAY_PUBLIC_KEY: z.string().default(""),
  ALIPAY_NOTIFY_URL: z.string().default(""),

  // ---- 七牛云（dev 共用 prod AK 仅 bucket 隔离；prod 强校验在 schema 外）----
  QINIU_ACCESS_KEY: z.string().default(""),
  QINIU_SECRET_KEY: z.string().default(""),
  QINIU_BUCKET: z.string().default(""),
  QINIU_CDN_URL: z.string().default(""),
  // 上传回调固定公网 URL（如 https://ems.ben-le.cn/api/upload/callback）。
  // 不配=不启用回调（当前默认）。一旦配置：① generateUploadToken 用它作 callbackUrl
  // ② 验签端用它作 requestURI，与七牛签名端共用单一来源。
  // 注：实测七牛 QBox 回调验签只签 path+query(+body)，host/scheme 不参与，故 Caddy 反代
  // 的 host/scheme 漂移其实不破坏验签；本字段主要消除 query/路由前缀漂移的边界风险并统一来源。
  QINIU_CALLBACK_URL: z.string().default(""),

  // ---- 业务阈值 ----
  CLASS_HOUR_LOW_THRESHOLD: z.coerce.number().int().positive().default(4),
  SALES_LOW_BALANCE_THRESHOLD: z.coerce.number().int().positive().default(24),
  ORDER_PAYMENT_TIMEOUT_HOURS: z.coerce.number().int().positive().default(24),

  // ---- Feature flags ----
  FF_ORDER_CANCEL_PHASE2: trueFalse.default("false"),
  FF_ORDER_CANCEL_PHASE2_CAMPUSES: z.string().default(""),
  FF_SHADOW_COMPARE: trueFalse.default("false"),
});

type Env = z.infer<typeof schema>;

// ---- prod 额外必填清单（dev 可空但 prod 不行）----
const PROD_REQUIRED_KEYS = [
  "QINIU_ACCESS_KEY",
  "QINIU_SECRET_KEY",
  "QINIU_BUCKET",
  "QINIU_CDN_URL",
  "WECHAT_PAY_MCH_ID",
  "WECHAT_PAY_API_KEY_V3",
  "WECHAT_PAY_SERIAL_NO",
  "WECHAT_PAY_NOTIFY_URL",
  "ALIPAY_APP_ID",
  "ALIPAY_PRIVATE_KEY",
  "ALIPAY_PUBLIC_KEY",
  "WECHAT_APP_ID",
  "WECHAT_APP_SECRET",
  "WECHAT_MINI_APP_ID",
  "WECHAT_MINI_APP_SECRET",
  "REDIS_URL",
] as const;

function buildEnv(): Env {
  const result = schema.safeParse(process.env);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  - ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    console.error(`\n❌ 环境变量校验失败：\n${issues}\n`);
    throw new Error(
      `Invalid environment configuration:\n${issues}\n参考 .env.${process.env.NODE_ENV === "production" ? "production" : "development"} 模板补齐缺失字段`,
    );
  }
  const data = result.data;

  if (data.NODE_ENV === "production") {
    const missing = PROD_REQUIRED_KEYS.filter((k) => !data[k]);
    if (missing.length > 0) {
      console.error(`\n❌ 生产环境必填字段为空：${missing.join(", ")}\n`);
      throw new Error(`Production env missing required keys: ${missing.join(", ")}`);
    }
  }
  return data;
}

// Edge/Client runtime：返回 Proxy，访问即 throw（防 secret 编译进 client bundle）
const edgeProxy = new Proxy({} as Env, {
  get(_, prop) {
    throw new Error(
      `env.${String(prop)} 仅在 Node runtime 可访问；当前 runtime=${process.env.NEXT_RUNTIME ?? "client/edge"}`,
    );
  },
});

export const env: Env = isNodeRuntime ? buildEnv() : edgeProxy;

// 便捷判定
export const isProd = env.NODE_ENV === "production";
export const isDev = env.NODE_ENV === "development";
