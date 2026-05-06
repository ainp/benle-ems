/**
 * Feature flag 系统（最简版本，零外部依赖）
 *
 * 用法：
 *   import { isPhase2EnabledForCampus } from "@/lib/feature-flags";
 *   if (isPhase2EnabledForCampus(order.campusId)) { /* 走 Phase 2 路径 *\/ }
 *
 * 配置：env var
 *   FF_ORDER_CANCEL_PHASE2=true               # 全局开关，false 时所有改动走老路径
 *   FF_ORDER_CANCEL_PHASE2_CAMPUSES=id1,id2  # 灰度白名单（空 = 全开）
 *   FF_SHADOW_COMPARE=true                    # 上线第一周临时启用，跑完关闭
 */

function envBool(key: string): boolean {
  return process.env[key] === "true";
}

function envCSV(key: string): string[] {
  const raw = process.env[key] ?? "";
  return raw.split(",").map((s) => s.trim()).filter(Boolean);
}

export const FEATURE_FLAGS = {
  /** Phase 2 总开关：撤销窗口 / outbox / 二维码过期 cron 等大改动 */
  ORDER_CANCEL_PHASE2: {
    enabled: envBool("FF_ORDER_CANCEL_PHASE2"),
    campusWhitelist: envCSV("FF_ORDER_CANCEL_PHASE2_CAMPUSES"),
  },
  /** 双写影子：仅上线第一周临时启用（撤销窗口模式 vs 老硬释放模式 diff 对比）*/
  SHADOW_COMPARE: {
    enabled: envBool("FF_SHADOW_COMPARE"),
  },
} as const;

/** 校区是否进入 Phase 2 灰度（false 时走 Phase 1 老路径） */
export function isPhase2EnabledForCampus(campusId: string | null | undefined): boolean {
  const f = FEATURE_FLAGS.ORDER_CANCEL_PHASE2;
  if (!f.enabled) return false;
  if (!campusId) return false;
  // 白名单为空 = 已全量开启
  if (f.campusWhitelist.length === 0) return true;
  return f.campusWhitelist.includes(campusId);
}

/** 不依赖 campusId 的入口：仅看全局开关（cron worker 用） */
export function isPhase2GloballyEnabled(): boolean {
  return FEATURE_FLAGS.ORDER_CANCEL_PHASE2.enabled;
}
