/**
 * 订单取消"撤销窗口"配置（纯常量，无任何 service 依赖）
 *
 * 抽出独立文件的原因：
 * cron/release-pending.ts 需要这个常量，若直接从 services/order-query.service 引入，
 * 会把整个 service 的依赖图（含 wechat-pay/alipay 的 Node 内置模块 import）
 * 跟着 instrumentation 链路被 Webpack 视为 Edge candidate，导致 build 失败。
 */

/** 撤销窗口长度（分钟）；与 release-pending cron 保持一致 */
export const UNDO_CANCEL_WINDOW_MINUTES = 15;
