# R2 审查报告 — 资金与状态机正确性（2026-06-09）

审查范围：`payment-state.ts` + `finance-payment.service.ts`（1573 行）+
`finance-refund.service.ts`（1689 行）+ `order-*.service.ts` + 支付回调 + offline 凭证审核 +
退费审批 + 课时回收 + 浮点金额扫描 + 事务原子性 / 隔离级别。

---

## 一、整体评价

资金状态机是**全仓质量最高的部分**，大量 lessons（#112/#127-137/#158 等）沉淀进了代码：

- **回调防复活完善**：`handleWechatNotify`/`handleAlipayNotify` 都做了幂等（status=10 跳过）+
  订单已取消（status=30）时标记 Payment=20 + 写 OrderStatusLog + Outbox 通知财务，不复活订单。
- **课时生成幂等**：`generateClassHoursForOrder` 用 `count>0 return` 守卫（class-hour-generator.ts:45），
  重复回调不会翻倍生成。
- **事务原子性有强约束**：`runScopedTx` 用 `prismaTxBase`（无 hook）+ `inScopedTx` 守卫，
  误用全局 `prisma.xx` 会 fail-loud（lessons #195），杜绝"另取连接逃逸外层事务"。
- **退费审批守卫到位**：`approveOrderRefund` 校验 `approvalStatus!==0` + 每期 `refundedAt` 防并发锁定 +
  `textbookRevenueRecognized` 防教材重退。
- **offline/wechat 分支严格**：`reviewOfflinePayment` 拒绝路径对 wechat/alipay 抛错（渠道已收款不能反悔），
  引导走「标记对账异常」三出口。
- **金额全程整数分**：浮点反模式扫描 0 命中，金额计算用 `Math.round` + 整数分，只在展示层 `/100 toFixed`。

---

## 二、确认的 bug / 风险

### 🟠 P2-1：`confirmRefund` 退款金额被重复计算（可能导致 Payment 提前标记全额退款）

文件 `finance-refund.service.ts:1655-1689`：

```js
await tx.refund.update({ where: { id: refundId }, data: { status: 10, ... } });  // line 1664：当前 refund 已成 status=10
// ...
const allRefunds = await tx.refund.aggregate({
  where: { paymentId: refund.paymentId, status: 10 },   // line 1671：PG read-your-writes，此 sum 已含当前 refund
  _sum: { refundPrice: true },
});
const totalRefunded = (allRefunds._sum.refundPrice || 0) + refund.refundPrice;  // line 1675：又 + 一次 → 双算
if (totalRefunded >= refund.payment.price) {
  await tx.payment.update({ where: { id: refund.paymentId }, data: { status: 20 } });  // 提前置"已退款"
}
```

**后果**：同一 paymentId 下做**部分退款**时，`totalRefunded` 被高估（当前退款额算两次），
更容易越过 `>= payment.price` 阈值 → Payment 被错误标记 status=20（已全额退款），
后续该 payment 的其余退款入口可能被堵。

**影响范围**：Payment.orderId 多为 @unique（一单一付一退场景不触发），但谈判型 / 多笔部分退款
共享 paymentId 时会触发。属真实逻辑错误。

**修复方向**：二选一——
1. aggregate 加 `id: { not: refundId }` 排除当前，再 `+ refund.refundPrice`（语义最清晰）；或
2. 去掉 `+ refund.refundPrice`，直接信任 aggregate（因当前已 status=10 被纳入）。
推荐方案 1（显式排除 + 显式加，可读性最好）。

### 🟡 P3-1：支付回调不校验回调金额与 Payment.price 是否一致

`handleWechatNotify`/`handleAlipayNotify` 用 `out_trade_no` 定位 payment 后，直接推进状态 +
生成课时，**从不比对回调里的 amount/total_amount 与 `payment.price`**。

native/precreate 模式下金额由商户端创建支付单时锁定，扫码端无法改金额，故现实风险低。
但属防御缺口：若渠道侧异常 / 未来接入用户可改金额的支付方式，会漏检金额不符。
**建议**：回调入口加 `if (notifyAmount !== payment.price) → 记 anomaly + 不推进 + 通知财务`。

### 🟡 P3-2：回调 / 审核的状态推进 update 缺乐观锁条件（并发窗口）

`handleWechatNotify` line 1413、`reviewOfflinePayment` line 327 等推进状态的
`tx.payment.update({ where: { id } })` 都是无条件更新，幂等只靠**事务开始时读一次** status 判断。
默认隔离级别 ReadCommitted 下，两个并发回调可都通过前置 `status!==10` 检查。

实际靠 PG 单行写锁串行化 + `generateClassHoursForOrder` 幂等 + `order.status===0/5` 二次条件兜底，
危害被收敛；但严格做法应是 `updateMany({ where: { id, status: { not: 10 } } })` 用受影响行数判幂等，
或对回调用 Serializable。**建议**：回调路径改乐观条件更新，关掉并发窗口。

---

## 三、观察点（非资损，记录备查）

- **OrderStatusLog 的 fromStatus 多处写死字面量**（如 approveOrderRefund line 1627 写死 `fromStatus: 10`），
  实际 from 可能已被前序流程改变。仅影响审计日志准确性，非资损。建议从 `order.status` 实读。
- **`approveOrderRefund` 的 `tx.order.update(status:40)` 无 from 条件守卫**：靠每期 refundedAt 校验兜底，
  并发下基本安全，但与"乐观条件更新"的最佳实践不完全一致。
- **offline 凭证审核不校验金额**：人工对账设计（财务看凭证图判断），可接受。

---

## 四、小结

R2 仅 1 个确认 bug（P2-1 confirmRefund 双算）+ 2 个 P3 防御缺口。资金核心整体可信赖。
P2-1 建议纳入修复批次（改动 1-2 行，风险低）。
