// 订单服务 - 统一导出入口
// 拆分为三个子模块：价格计算、订单创建/支付、订单查询/管理

export type { PriceCalcResult } from "./order-price.service";
export { calculatePrice } from "./order-price.service";

export { createOrder, resubmitOrder } from "./order-crud.service";
export { confirmPayment } from "./order-payment.service";

export {
  queryOrders,
  getOrderById,
  updateOrder,
  cancelOrder,
  deleteOrder,
  getOrderCancelLog,
  undoCancelOrder,
  UNDO_CANCEL_WINDOW_MINUTES,
} from "./order-query.service";
