# 订单操作与维护手册

> **版本：** v3.7.2（partial 转期对齐整期转，不新建期，2026-05-17）
> **适用对象：** 本乐戏剧教育所有涉及订单操作的人员（销售/前台/校管/财务/超管/运维）
> **特别强调：** 取消订单与退费规则、对**钱**和**各类实体**的具体走向、灰度运维 SOP

> **v3.7.2（2026-05-17）partial 转期不再新建期 — 对齐整期转语义**
>
> 修复 v3.7 设计 bug：partial 拆期转期后订单期数 +1（原期缩水 + 新期承载满课时），破坏整期转 v2.2 早就解决的「期数恒定 + 按时间线 reseq + 转期历史挂原期位置」三件事。
>
> v3.7.2 起 partial 转期 settle 算法跟整期转 whole 完全对齐：直接修改原期 P1.season / periodHours / tuition（满期金额）+ consumedHours 保留 + classId 置 null + 退原班，不新建期。
>
> 存量数据迁移：`POST /api/admin/migrate-partial-merge-back`（settings:write）+ 脚本 `scripts/migrate-partial-merge-back-prod.mjs --apply`。
>
> 财务 quirk：partial 拆期后已消耗课时在账面上"归属转移"到新季节（attendance 历史不动），与整期转一致。
>
> 详见 lessons #160。

> **v3.7.1（2026-05-17）补差订单支付即激活转期 — lessons #159 一致性修复**
>
> 修复 v3.5（lessons #135）课时入账推前到 status=5 时遗漏的转期激活路径：补差订单已支付（status=5）但 PeriodTransfer 仍 pending → 课时账户没增加、新期没建立、合同没更新、转期历史没显示。
>
> 4 处 `Order.status 进入 5` 路径（createOfflinePayment / handleWechatNotify / handleAlipayNotify / simulatePaymentSuccess）统一接入 `tryActivateTransfersForOrder` hook；原 status=10 路径（reviewOfflinePayment / reapproveReconcileAnomaly）保留作幂等兜底。
>
> prod 存量修复入口：`POST /api/admin/repair-pending-transfers`（settings:write）+ 脚本 `scripts/repair-pending-transfers-on-pay-prod.mjs --apply`。
>
> 影响：whole + partial 两路径都受益；客户支付补差订单后**立即**看到转期生效 + 课时到账 + 合同更新，不再等 T+1。

> **v3.7（2026-05-17）Phase 7 已消耗课时拆期补满**
>
> 解除「已消耗课时不能按期退/转期」P0：
> 1. **partial 退费**：按未消耗比例折算（rolling + multi-seasonal 共用一套；plan V2 谈判金额对齐整单退）
> 2. **partial 拆期转期**：直接改原期 season + 满期金额（v3.7.2 重构后，跟整期转 whole 一致不新建期 — 详见 §11.3 + lessons #160）
> 3. **退期 = 退班**：审批通过后自动调 `detachStudentFromClassIfNoActivePeriod` helper — 学生在原班无其他活动期才 ClassStudent.status 1→2
> 4. **教材规则不变**：textbookRevenueRecognized=true 的期教材不退（C1，与整单退一致）
> 5. **守卫**：rolling 仍不支持转期；partial 模式 ref 期排除 refundedAt + splitFromTransferAt 已设的期；partial 模式强制同教材沿用
>
> 详见 §10.9（退费）+ §十一（转期）+ Changelog v3.7。

> **v3.6（2026-05-13）offline 扩展三出口闭环 — 凭证拒绝不再是 offline 的唯一异常出口**
>
> 修复 v3.4 留下的 offline 死锁：财务对 offline 单点「凭证拒绝」直接 `Payment 5→30 + Order 5→0` 退回销售「重新提交凭证」，根本不走 v3.4 三出口（reapprove / mismatch / lost）。根因是 v3.4 把 offline 排除在三出口外，4 个 service 都有 `payMethod==="offline"` 守卫——但 offline 同样存在三种真实异常结局（误判 / 金额不符 / 全丢账），全部砸到「凭证拒绝→回滚待支付」=「销售白跑一遍上传凭证流程」=「财务责任被丢回销售」。
>
> **方案 A（用户确认）**：offline 也走三出口；「凭证拒绝（作废）」保留作快捷路径，**仅在凭证一眼是错时使用**（拍错单/PS 截图）。
>
> | 异常情况 | v3.5 之前 | v3.6 起 |
> |---|---|---|
> | 凭证一眼错（PS / 拍错单）| 拒绝凭证 5→0（销售重交）| 拒绝凭证 5→0（保留，快捷）|
> | 钱已到（财务先前看错流水）| ❌ 只能拒绝凭证退回 0 销售重跑 | 标记异常 → 重新对账通过 5→10 |
> | 实到金额不符订单价 | ❌ 同上，且无法回退给客户 | 标记异常 → 金额不符退款 refundType=6 |
> | 全丢账（银行未到账）| ❌ 同上，留死单给运维 | 标记异常 → 确认丢账 5→30 |
>
> **5 处后端改动**：
> 1. `markReconcileAnomaly` 删 offline 守卫（v3.6 起 offline 也能标异常）
> 2. `reapproveReconcileAnomaly` 加 `isOffline` 分支：offline 时检查 `payment.status===5`（非 10），update 时推 `status=10 + successTime + channelCode=offline_${subChannel}`
> 3. `createReconcileMismatchRefund` 同 `isOffline` 分支（status=5 检查）
> 4. `closeReconcileLost` offline 时 Payment **5→30**（非 10→30）
> 5. `approveReconcileMismatchRefund`（finance-refund.service）加 `expectedPaymentStatus = isOffline ? 5 : 10` 分支
>
> **前端改动**（`payment-review-dialog.tsx`）：
> - 顶部注释更新为 v3.6 三按钮版
> - `isReconcileAnomaly` 判定：`((isOffline && status===5) || (!isOffline && status===10))`（offline 异常态 status 是 5 不是 10）
> - offline 按钮区由原**二按钮**（拒绝 / 通过）改**三按钮**（拒绝凭证 / 标记异常 / 通过）；wechat/alipay 维持二按钮（标记异常 / 通过）
> - 文案：offline 时「审核意见（拒绝凭证 / 标记异常时必填）」
>
> **验证脚本**：
> - `verify-reconcile-offline-dev.mjs` dev 4/4 全绿：anomaly → reapprove → mismatch+approve → close-lost 四条路径
> - `verify-reconcile-offline-prod.mjs` prod round-trip：找一个 `offline+status=5+reviewStatus=1` 活跃单 → 调 anomaly 标异常 → 调 reapprove 复位（reviewStatus 1→3→2，Payment.status 5→10，Order 5→10）。等于"先标异常再复位 = 走完正常对账流程"，prod 上安全无破坏
>
> **影响隔离性**：v3.6 不改变现有 offline 快捷路径行为——「凭证拒绝（作废）」按钮还在，逻辑还是 Payment 5→30 + Order 5→0；只是新增「标记异常」按钮通往三出口。

> **v3.6.1（2026-05-13）UX 微调 — 点「标记对账异常」后弹窗自动切换到三出口面板**
>
> 用户反馈：v3.6 上线后点「标记对账异常」会**关闭弹窗**，财务必须在列表里再点一次"详情"重新打开才能选三出口。UX 多一步无意义点击。
>
> **修复**：`payment-review-dialog.tsx` 加 `localAnomalyMark` 本地兜底 state——点「标记对账异常」成功后**不关弹窗**，本地立即把 `isReconcileAnomaly` 推为 true → UI 切换到三出口面板。同时父组件 onSuccess 触发列表刷新，下次点开列表已是 reviewStatus=3 状态。
>
> **三处改动**：
> - 新 state：`const [localAnomalyMark, setLocalAnomalyMark] = useState<{ comment, time } | null>(null)`
> - `isReconcileAnomaly` 加 `|| !!localAnomalyMark` 兜底；`isReviewing` 加 `&& !localAnomalyMark` 防止双面板冲突
> - `handleAction("anomaly")` 成功后不调 `onOpenChange(false)`，改 setLocalAnomalyMark + 清空 comment 准备三出口
> - 历史标记段加「（刚刚）」标识 + 用 localAnomalyMark 兜底显示用户刚提交的说明
> - Dialog `onOpenChange` 包装成 `handleOpenChange`，关弹窗时统一重置所有本地 state（comment / actualAmount / reconcileAction / localAnomalyMark）
> - 顶部红 banner「对账异常 — 待处理」原来只在 wechat/alipay 显示，**修复同步显示在 offline 异常态**（异常 banner 升到顶部，凭证图片在下方并列）
>
> **验证**：`scripts/verify-anomaly-auto-switch-dev.mjs` dev 端到端 7 项断言全绿（弹窗不关 / 三按钮可见 / 顶部 banner / 历史标记刚刚标识 / 刚提交说明显示）。

> **v3.5（2026-05-13）ClassHour 入账时机推迟到 status=5 — 钱已到客户口袋后才入账**
>
> 修复历史"乐观入账"语义矛盾：销售新建订单后直接关闭支付弹窗（**未支付、未提交凭证**），订单详情页「课时账户」却显示 1/1 已到账。订单状态 `status=0 待支付` 与课时账户「已到账」自相矛盾，UX 误导且为报表口径埋雷。
>
> **新语义**：课时入账 = **客户钱已离开自己口袋**
>
> | Order.status | 含义 | ClassHour |
> |---|---|---|
> | 0 「待支付」 | 钱还在客户口袋 | ❌ **未生成** |
> | 5 「已扣款待对账」 | 凭证已提交 / 渠道方已确认 | ✅ **已生成** |
> | 10 「已对账」 | 财务核账通过 | ✅ 保持 |
> | 30 「已取消」 | 副作用全释放 | ❌ 已回收 |
> | 40 「已退费」 | 钱退回客户 | 已退完 |
>
> **生成入口（5 处）**：
> 1. `createOfflinePayment`（提交线下凭证 → 0→5）
> 2. `handleAlipayNotify`（支付宝回调成功 → 0→5）
> 3. `handleWechatNotify`（微信回调成功 → 0→5）
> 4. `simulatePaymentSuccess`（开发模拟 → 0→5）
> 5. `approveOrder`（审批通过且 Payment.reviewStatus=1 → 0→5）
> 6. `reviewOfflinePayment` approve（兜底，幂等，存量兼容）
>
> **回收入口（3 处）**：
> 1. `cancelOrder`（status=0 取消 → 守卫"未消耗"才回收）
> 2. `reviewOfflinePayment` reject（凭证作废 5→0 → 回收课时）—— **v3.5 新增**
> 3. 退费路径（refundType=1/3/5/6 在 approve 时回收）—— 既有逻辑
>
> **关键设计点**：
> - `generateClassHoursForOrder` 自带 `existing > 0 跳过` 防重复机制，多路径调用是安全的
> - 取消订单守卫不变：任一 ClassHour 已消耗 → 拒绝取消，必须走退款（status=0 时新设计下不会触发，但守卫保留作防御）
> - 报表口径不变：listOrders / paidOrderCount / reconciledOrderCount 仍按 Order.status 过滤
>
> **存量数据修复**：admin API `POST /api/admin/cleanup-pending-order-classhours` 扫 `Order.status=0 + 未消耗 ClassHour` 全量回收 + 写 OrderStatusLog（reasonCode=`classhour_cleanup_pending_order`）。dev 库首跑清理 44 单；**prod 需在上线后手动调用一次**。
>
> **验证脚本**：`scripts/verify-classhour-timing.mjs` 端到端 7 步覆盖（登录 → 清理 → status=0 无课时 → 提交凭证 5+入账 → reject 0+回收 → 重提 5+入账 → approve 10+保持）；dev 真实跑通 O20260428784304（¥960 旧课程体系 30 课时）。

> **v3.4（2026-05-13）对账异常三出口闭环 refundType=6 — 不留死锁**
>
> 修复 lessons #127 末尾留下的「对账异常」死锁：财务点「标记对账异常」后 `Payment.reviewStatus=3 + Order 维持 5`，但取消订单/退费/对账三个入口全堵死，订单永远卡住（prod O20260513253283 ¥0.10 特殊类别减免单实测）。原 `markReconcileAnomaly` 只发 outbox 告警就收手，把脏活留给运维 SQL。
>
> **新增三条可操作出口**，每个对应一种真实业务结局（财务在对账弹窗 reviewStatus=3 时点击）：
>
> | # | 业务结局 | 操作按钮 | 数据动作 |
> |---|---|---|---|
> | A | 误判（最高频）：财务先前对错流水/T+1 没到 | **重新对账通过** | `Payment.reviewStatus 3→2` + `Order 5→10`，复用 reviewOfflinePayment approve 后半段 |
> | B | 金额不符（少收手续费 / 多收）：钱到了但对不上订单价 | **金额不符退款**（输入实付金额）| 建 `Refund(refundType=6, refundPrice=actualAmount, plan.mode=reconcile_mismatch)` 进财务退款审批 + `Payment.reviewStatus 3→2` + `Order` 维持 5 |
> | C | 全丢账（极罕见）：渠道方退回/拒结算，公司没收到钱 | **确认丢账并关闭** | `Payment 10→30` + `Order 5→30` + 副作用回滚（课时回收 + 优惠/线索/定金释放）。**不建 Refund**（钱没收到无款可退）|
>
> **B 路径的二段审批**：财务通过 refundType=6 工单后，`approveReconcileMismatchRefund` 执行 `Payment 10→20` + `Order 5→30` + 副作用回滚（与 refundType=5 高度对齐）。**少收/多收一律全额退给客户**（钱原路退 `actualAmount`）；销售如需重启交易让客户重新下单。系统不在「修正实付金额」流程里自动建补款 Payment（评估去 `Payment.orderId @unique` 1:N 升级会连锁影响 50+ 处 UI，业务上更贴近"线下让客户补差 + 财务到订单页重新发起支付"的旧解绑机制）。
>
> **新增 3 个 API 路由** + 1 处 refund dispatch：
> - `POST /api/payments/[id]/reconcile/reapprove`
> - `POST /api/payments/[id]/reconcile/mismatch-refund` （body: `{ actualAmount, reviewComment }`）
> - `POST /api/payments/[id]/reconcile/close-lost`
> - `PATCH /api/refunds/[id]?action=approve` 加 `refundType=6` 分发到 `approveReconcileMismatchRefund`
>
> **UI 配套**：
> - 财务对账弹窗 `reviewStatus=3 + status=10`（wechat/alipay）时把 readonly 模式替换为**三按钮处理面板** + 二级确认（金额不符出现"实付金额（元）"输入框）— v3.6 起 offline + `status=5 + reviewStatus=3` 同样进入三按钮面板
> - 订单详情红 banner 三出口说明 + 顶部「前往对账异常处理」按钮
> - finance-refund-tab 「金额不符退」橙色 Badge + 弹窗显示订单价/实到/差额明细
>
> **refundType=6 全仓 6 处同步**（lesson #128 清单）：schema.prisma 注释 / queryClassHourRefunds in [1,2,3,5,6] / api/refunds/[id]?action=approve dispatch / finance.service barrel / finance-refund-tab Badge + 弹窗明细分支。
>
> **prod 验证**：`scripts/verify-reconcile-reapprove-prod.mjs` 在真实存量订单 O20260513253283 上跑通 reapprove 5→10；3 个 dev 验证脚本（reapprove / mismatch+approve / close-lost）全程通过。

> **v3.3（2026-05-13）Payment.status=5「已支付待对账」第三方语义对齐**
>
> 修复"订单详情显示已支付待对账 / 财务管理页第三方却显示待支付"自相矛盾问题：
> - **根因**：v3.0 引入 Order.status=5 时仅对齐了 Order，Payment 这层没同步——第三方凭证提交后 `Payment.status=0`、微信/支付宝回调后 `Payment.status=10`。三路径用了两个数字，财务管理页 PAY_STATUS 字典里 `0=待支付` 必然把第三方那条行错显成「待支付」。
> - **修复**：`createOfflinePayment` / `createOfflineDepositPayment` 创建时 `status=5`（与 Order.status 对齐）；`PAY_STATUS` 字典补 `5: 已支付待对账`；`reviewOfflinePayment` 通过分支 5→10 自然兼容。
> - **三路径状态对照**（修复后）：
>   | 路径 | 回调/凭证提交后 Payment.status | reviewStatus | 财务管理页文案 |
>   |---|---|---|---|
>   | 第三方（offline）| **5**（v3.3 新）| 1 | 已支付待对账 |
>   | 微信支付 | 10 | 1 | 已支付 |
>   | 支付宝 | 10 | 1 | 已支付 |
>   | 三路径财务对账通过后 | **10** | 2 | 已支付 |
> - **存量回填**：admin API `POST /api/admin/backfill-payment-status-5` 扫 `payMethod='offline' AND status=0 AND reviewStatus=1` 全量改 5。prod 首跑修复 6 条（含 O20260512087252）。
> - **设计原则**（lessons #132）：同一业务事件在多张表同步状态时，必须用同一语义编码。Order.status=5「已支付待对账」与 Payment.status=5 一一对应；不允许"我这层叫 0 另一层叫 5"导致跨页面口径分裂。
>
> 影响隔离性确认：`finance-refund.service.ts` 三处 `payment.status !== 10` 不受影响（5 进不去退款入口）；`order-approval.service.ts` 双通过检查 `status===10` 不受影响；`cancelOrder` 内 `where: { status: 0 }` 只关闭 wechat/alipay 未支付单（status=5 的订单本就被 status==5 守卫拦截不允许取消）。

> **v3.2（2026-05-12）引入 Order.status=40「已退费」终态 + 按期退两步审批**
>
> 修复两个关联问题：
> 1. **权限组合死锁**：按期退 dialog 一个按钮串调 `orders:write`（创建申请）+ `finance:write`（立即审批），sales/campus_admin 卡第 2 步、finance 卡第 1 步，所有非 super_admin 角色都退不了款。修复：拆为「销售提交申请 → 财务审批」两步法（与整单退/refundType=4/5 完全对齐）。
> 2. **退费完成后状态不可视**：approveOrderRefund / approvePeriodRefund 全期退完后 Order.status 维持 10，列表/详情看上去仍是「已对账」，期级「退费」按钮还可重复点。修复：引入 **`Order.status=40`「已退费」终态**，UI 复合 Badge 区分整单退/按期退（全）/ 部分退费 X/Y，期级按钮（退费/选班/转期）按 `OrderItemPeriod.refundedAt` 置灰。
>
> 报表口径不变：`paidOrderCount [5,10,20]` 与 `reconciledOrderCount [10,20]` 都不计 40（40 表示钱已退给客户，从对账营收/在册付款中移出）。
>
> 存量数据修复：admin API `POST /api/admin/backfill-order-status-40` 自动识别「status=10 但全期 refundedAt 已设」回填到 40 + 写 OrderStatusLog。prod 上首跑修复 3 单。

> **v3.1（2026-05-12）新增「审批拒退」refundType=5 闭环**
>
> 闭环修复「审批被拒 + 客户已扣款」死锁：销售提交大额优惠订单（approvalStatus=1 待审批） → 客户在审批人决策前就扫码付款（微信/支付宝回调到达 → status 推到 5） → 审批人拒绝订单（approvalStatus → 3）。此前该状态下：
> - 财务对账页（reviewStatus=1→2）守卫被 reviewStatus=3 挡住，无法操作
> - 整单退费（refundType=3）守卫 `Order.status=10`，status=5 进不去
> → 死锁。
>
> v3.1 修复：`rejectOrder` 已扣款分支**自动生成 Refund(refundType=5)「审批拒退」工单**，进入「财务管理 / 退款审批」列表；财务通过后副作用：
> - `Payment.status: 10 → 20`（已退款）+ `reviewStatus=3` 保持
> - `Order.status: 5 → 30`（已取消）+ `cancelReasonCode="approval_rejected_refunded"`
> - ClassHour 全回收 + 释放优惠券 / 线索 / 定金（与 cancelOrder Phase 1 一致硬释放）
> - 实际渠道方原路退款由财务到商户后台手工操作（与 refundType=3 一致 SDK 仅记账）
>
> UI 配套：订单详情页 `status=5 && approvalStatus=3` 独立红 banner + 「前往退款审批」按钮（链接 `/finance?tab=refunds`）；财务页支持 `?tab=refunds` URL 参数定位。

> **v3.0 状态机时代（Phase 3 + Phase 4 合并版本）**
>
> 命名说明：旧 v2.x 子版本号易混淆（曾用 v2.0=Phase 3 / v2.1=Phase 4）。**自 2026-05-07 起统一为 v3.x**，与 Order.status 状态机第 3 代对齐：
> - v1.x = 单状态（0/10/20/30），状态机第 1 代
> - v2.x = 引入审批 + Phase 2 灰度，状态机第 2 代
> - **v3.x** = 引入 status=5「已支付待对账」+ 整单退费，状态机第 3 代
>
> **v3 关键变化合订（必读）**
> - **状态机引入 status=5「已支付待对账」**：第三方/微信/支付宝三种支付都有 T+1 结算延迟，客户端"扫码成功"≠ 公司银行账户已到账。三种支付方式回调成功后**统一推到 status=5**，财务对账通过后才到 status=10
> - **取消订单 vs 退费 严格分离**：
>   - 取消唯一入口 `status=0`（无客户扣款）
>   - 退费唯一入口 `status=10`（已对账）/ `status=5 + approvalStatus=3`（审批拒退，v3.1）
>   - `status=5 && approvalStatus≠3` 是过渡态，**两种破坏性操作都禁止**，必须先经财务对账（→10）或凭证作废（→0）
> - **整单退费**（多期 SKU 一键退）：理论值 + 销售/家长谈判后实际值，差额需说明 + 多退需 OVER 确认 + 仅超管/校管可批
> - **审批拒退**（v3.1，refundType=5）：审批被拒 + 客户已扣款场景的唯一退款入口，自动建工单 → 财务审批通过 → 订单作废 + 全副作用回收
> - **教材精细处理**：按 `textbookRevenueRecognized` 字段判断（已确认收入不退，未确认全退）
> - **ClassHour 入账时机**（v3.5）：钱已离开客户口袋（status=5）后才入账，待支付（status=0）不入账；凭证作废（5→0）回收课时
> - **取消订单时未消耗课时自动回收**（ClassHour + Ledger 删除）；任一课时已消耗 → 拒绝取消，必须走退款
> - **微信/支付宝晚到回调防御**：取消后晚到的支付回调不会"复活"已取消订单，会触发财务工单
> - **新增"在途资金"看板**：财务页一眼看到三种支付方式各自待对账的金额
> - **报表口径拆分**（v3）：客户视角"已付款" = `status ∈ [5,10,20]`，财务视角"已对账营收" = `status ∈ [10,20]`

> **历史版本备注（已归并到 v3.0）**
> - 引入 `Order.status=5`「已支付待对账」中间态：**第三方/微信/支付宝三种支付方式都有 T+1 结算延迟**，客户端"扫码成功"≠ 公司银行账户已到账。新模型下三种支付方式回调成功后**统一推到 status=5**，财务对账通过后才到 status=10
> - **status=5 严禁直接取消订单**（钱已扣款），按 payMethod 引导：offline → 财务"作废凭证" / 微信支付宝 → 走退款流程
> - 取消订单时**未消耗课时自动回收**（ClassHour + Ledger 删除）；任一课时已消耗 → 拒绝取消，必须走退款
> - **微信/支付宝晚到回调防御**：取消后晚到的支付回调不会"复活"已取消订单，会触发财务工单
> - **新增"在途资金"看板**：财务页可一眼看到三种支付方式各自待对账的金额

---

## 目录
- [一、订单全生命周期总览](#一订单全生命周期总览)
  - [1.1 订单状态机](#11-订单状态机)
  - [1.2 涉及的核心实体](#12-涉及的核心实体)
  - [1.3 角色权限矩阵](#13-角色权限矩阵)
- [二、⭐ 取消订单完整指南（重点）](#二-取消订单完整指南重点)
  - [2.1 何时能取消](#21-何时能取消)
  - [2.2 取消原因 8 项及其约束](#22-取消原因-8-项及其约束)
  - [2.3 取消后对各实体的影响（实体走向地图）](#23-取消后对各实体的影响实体走向地图)
  - [2.4 ⭐ 钱的具体走向（最关键）](#24--钱的具体走向最关键)
  - [2.5 审计记录解读](#25-审计记录解读)
- [三、退款 vs 取消（必懂的边界概念）](#三退款-vs-取消必懂的边界概念)
- [四、各角色操作 SOP](#四各角色操作-sop)
  - [4.1 销售（sales）/ 前台（receptionist）](#41-销售sales-前台receptionist)
  - [4.2 校区管理员（campus_admin）](#42-校区管理员campus_admin)
  - [4.3 财务（finance）](#43-财务finance)
  - [4.4 超级管理员（super_admin）](#44-超级管理员super_admin)
  - [4.5 教师（teacher）](#45-教师teacher)
- [五、常见问题排查](#五常见问题排查)
- [六、SQL 速查（DBA / 财务对账用）](#六sql-速查dba--财务对账用)
- [七、Phase 2 已上线能力速览](#七phase-2-已上线能力速览2026-05-06-起)
- [八、Phase 2 灰度运维 SOP](#八phase-2-灰度运维-sop)
  - [8.1 每日健康检查](#81-每日健康检查必做1-分钟)
  - [8.2 全量上线 SOP](#82-全量上线-sop灰度跑稳-3-天后)
  - [8.3 三层回滚预案](#83-三层回滚预案)
  - [8.4 Cron worker 异常排查](#84-cron-worker-异常排查)
  - [8.5 微信通知模板配置维护](#85-微信通知模板配置维护)
- [九、Phase 3「已支付待对账」升级摘要（2026-05-07）](#九phase-3已支付待对账升级摘要2026-05-07)
  - [9.1 新状态机 + 财务对账闭环](#91-新状态机--财务对账闭环)
  - [9.2 三种支付方式统一对账 SOP](#92-三种支付方式统一对账-sop)
  - [9.3 在途资金看板](#93-在途资金看板)
  - [9.4 异常事件处理（延迟回调 / 对账异常）](#94-异常事件处理延迟回调--对账异常)
- [十、退费操作完整指南（Phase 4 / v3.1 / v3.2 / v3.7）](#十退费操作完整指南phase-42026-05-07v31-含审批拒退v32-含-status40-终态--按期退两步审批v37-phase-7-含已消耗课时拆期补满)
  - [10.1 退费触发条件矩阵](#101-退费触发条件矩阵)
  - [10.2 单期退费 SOP](#102-单期退费-sopv32-两步审批--终态升级)
  - [10.3 整单退费 SOP](#103-整单退费-sop)
  - [10.4 教材退还规则](#104-教材退还规则)
  - [10.5 谈判型退款（实际值 vs 理论值）](#105-谈判型退款实际值-vs-理论值)
  - [10.6 审批拒退 SOP（refundType=5，v3.1）](#106-审批拒退-soprefundtype5v31-新增)
  - [10.7 退费 SQL 速查](#107-退费-sql-速查)
  - [10.8 status=40 终态数据修复（v3.2）](#108-status40-终态数据修复v32一次性)
  - [10.9 已消耗课时按期退（v3.7 partial 拆期）](#109-已消耗课时按期退v37-phase-7-partial-拆期)
- [十一、转期操作完整指南（v2.0~v2.3 + v3.7 拆期补满）](#十一转期操作完整指南v20v23--v37-phase-7-拆期补满)
  - [11.1 转期触发条件矩阵](#111-转期触发条件矩阵)
  - [11.2 三种结算路径（whole 与 partial 共用）](#112-三种结算路径whole-与-partial-共用)
  - [11.3 partial 拆期算法（v3.7 核心）](#113-partial-拆期算法v37-核心)
  - [11.4 操作 SOP](#114-操作-sop)
  - [11.5 撤销 pending transfer](#115-撤销-pending-transfer)
  - [11.6 转期 SQL 速查](#116-转期-sql-速查)
  - [11.7 禁忌与边界](#117-禁忌与边界)

---

## 一、订单全生命周期总览

### 1.1 订单状态机

`Order.status` 取值表（v3.0 引入 status=5；v3.1 新增审批拒退；v3.2 新增 40 已退费终态）：
| 值 | 中文 | 业务含义 | 可执行动作（v3.2）|
|---|---|---|---|
| **0** | 待支付 | 订单已创建，未尝试付款 / 凭证被拒后回退 | 取消（回收课时）、提交凭证、扫码支付。**不能退费** |
| **5** | **已支付待对账（v3.0 新）** | 客户已扣款（凭证已上传 / 微信回调 / 支付宝回调），财务对账中 | **禁止取消**（按 payMethod 引导）；**禁止整单/单期退费**；财务"通过"→ 10；offline 财务"拒绝凭证（快捷）"→ 0；**`approvalStatus=3` 死锁态走 refundType=5 审批拒退**（v3.1）；**`reviewStatus=3` 走三出口**（v3.4 wechat/alipay + v3.6 扩展到 offline，详见 §2.4 场景 E）|
| **10** | 已对账（=已支付） | 财务核对资金已到公司银行账户 | **不能取消**（走退款）；**单期退费 / 整单退费**唯一入口（v3.0）|
| **20** | 已完成 | 订单履约完毕（消课用尽 / 业务关闭）| 仅查看 |
| **30** | 已取消 | 订单作废，副作用已释放，未消耗课时已回收 | 仅查看（Phase 2 灰度内支持 15 分钟内撤销）|
| **40** | **已退费（v3.2 新）** | 订单所有 OrderItemPeriod 都 refundedAt 已设（整单退或按期退全部完成）| **终态**，仅查看。所有退费/取消/删除/转期入口都拒绝 |

**核心规则（v3.2）**：
- **取消订单**唯一入口 = `status=0`（客户从未扣款，无资金往来）
- **退费**入口（按场景分流）：
  - `status=10` → 单期退费（refundType=2，**两步审批**：销售提交 → 财务通过）/ 整单退费（refundType=3）/ 按课时退费（refundType=1）
  - `status=5 && approvalStatus=3` → 审批拒退（refundType=5，v3.1，由 rejectOrder 自动建工单）
  - 转期差价 → refundType=4（同 status=10）
- `status=5 && approvalStatus≠3` 是过渡态，不允许任何破坏性操作（取消 / 退费），必须先经财务对账（→10）或凭证作废（→0）
- `status=40` 是**终态**，所有退费/取消/删除/转期入口都拒绝，文案统一「订单已退费完成，无需再退/取消」

`Order.approvalStatus`（审批状态，独立维度）：
| 值 | 中文 | 含义 |
|---|---|---|
| 0 | 不需审批 | 订单金额/优惠未触发审批阈值 |
| 1 | **待审批** | 此时**禁止取消**，必须先等审批结果 |
| 2 | 已通过 | 可正常进入支付/取消流程 |
| 3 | 审批拒绝 | `status=0` 时销售可"编辑重提交"或"取消订单"；**`status=5` 时走「审批拒退」refundType=5 流程**（v3.1）|

**🆕 (v3.1) 死锁态识别**：`Order.status=5 && Order.approvalStatus=3 && Payment.reviewStatus=3` 是**「审批被拒+客户已扣款」死锁**。该状态：
- 不是普通待对账（reviewStatus=3 已是终态，无法点"对账通过"）
- 不是普通退费（status=5 进不了整单退费的 status=10 守卫）
- **必须**走 refundType=5「审批拒退」工单，由财务到「财务管理 / 退款审批」处理
- 系统在 `rejectOrder` 已扣款分支自动生成该工单（幂等），无需销售/财务手动建

状态扭转图（v3.5）：
```
        创建订单（不生成课时，v3.5 起）
          ↓
     status=0 (待支付) ────────────────────── 取消（无副作用）─→ [30]
       │ │ │
       │ │ └── 微信/支付宝扫码回调 ─┐
       │ └──── 提交线下凭证         │  ⭐ ClassHour 在此入账（v3.5）
       │           ↓                ↓
       │      status=5 (已支付待对账)──── ❌ 禁止直接取消（守卫）
       │           │
       │     ┌─────┴─────┐
       │     │           │
       │   财务通过      财务拒绝（仅 offline，回收 ClassHour）
       │     ↓           ↓
       │  status=10   status=0（凭证作废，可重新提交）
       │     │
       │     ├── 申请退款 ─→ Refund 流程
       │     │     ├─ 整单退（refundType=3）approve  ─→ 直接 status=40
       │     │     └─ 按期退（refundType=2）approve  ─→ 全期退完聚合判断 ─→ status=40
       │     │                                        └→ 部分退完保持 status=10 + 显示「部分退费 X/Y」
       │     │
       │     └── 履约完毕 ─→ status=20
       │
       └── 24h 未支付 ─→ 系统自动取消（Phase 2）→ status=30
                          cancelReasonCode=payment_timeout
                          （仅 status=0 才扫，status=5 不动）

     [40] 已退费（终态）：审批/退费/取消/删除入口全拒绝
```

**Payment.reviewStatus**（对账状态，三种支付方式统一）：
| 值 | 含义（v3.0 起统一） |
|---|---|
| 0 | 不适用（如未提交凭证 / 未生成 payment）|
| 1 | **待对账**（offline=凭证待审核 / wechat/alipay=回调到达待财务核对到账）|
| 2 | 对账通过（财务确认已到银行账户）|
| 3 | 对账失败（**v3.6 起三种支付方式都走对账异常三出口**）。财务在对账弹窗选三出口处理（重新对账通过 / 金额不符退款 / 确认丢账关闭）。注：offline 仍保留「拒绝凭证（作废）」快捷路径 → Payment 5→30 + Order 5→0，但该路径**不进入 reviewStatus=3**，仅用于凭证一眼是错的场景 |

### 1.2 涉及的核心实体

| 实体 | 表名 | 与订单关系 | 取消订单时是否动 |
|---|---|---|---|
| **Order**（订单） | `orders` | 主体 | ✅ 状态扭转 + 审计字段 |
| **OrderItem**（订单项）| `order_items` | 1:N | ❌ 不动（保留作历史）|
| **OrderItemPeriod**（按期教材/学费）| `order_item_periods` | 1:N | ❌ 不动 |
| **Payment**（支付凭证） | `payments` | 1:1 | ✅ 待支付的 status=0→30 |
| **Coupon**（优惠券）| `coupons` | N:1 | ✅ 释放回学生钱包（status→1）|
| **PromotionCode**（优惠码）| `promotion_codes` | N:1 | ✅ 释放回码池（status→1）|
| **Deposit**（定金）| `deposits` | 1:N | ⚠️ **仅还原状态，钱不退** |
| **OrderApproval**（审批单）| `order_approvals` | 1:1 | ❌ 不动（待审批中禁止取消）|
| **Agreement**（合同）| `agreements` | 1:N | ❌ 不动（已签合同保留作存档）|
| **ClassHour**（课时账户）| `class_hours` | 1:N | ✅ **v3.0 新规则**：未消耗的全删；已消耗则禁止取消 |
| **ClassHourLedger**（课时流水）| `class_hour_ledgers` | 1:N via ClassHour | ✅ 与 ClassHour 一起删（同事务）|
| **Refund**（退款单）| `refunds` | N:1 via Payment | ❌ 不动（独立流程）|
| **OrderStatusLog**（审计日志）| `order_status_logs` | 1:N | ✅ 必写一条（含 metadata 快照 + recycledClassHourCount）|

### 1.3 角色权限矩阵

| 操作 | super_admin | campus_admin | sales | receptionist | finance | teacher |
|---|---|---|---|---|---|---|
| 创建订单 | ✅ 全校区 | ✅ 本校区 | ✅ 自己的客户 | ✅ 本校区 | ❌ | ❌ |
| 查看订单 | ✅ 全部 | ✅ 本校区 | ✅ 自己的 | ✅ 本校区 | ✅ 本校区只读 | ❌ |
| 编辑订单 | ✅ | ✅ 本校区 | ✅ 自己的 | ✅ 本校区 | ❌ | ❌ |
| **取消订单** | ✅ 全部 | ✅ 本校区 | ✅ 自己的 | ✅ 本校区 | ❌ | ❌ |
| 审批订单 | ✅ | ✅ 本校区 | ❌ | ❌ | ❌ | ❌ |
| **财务对账**（含 offline 凭证 + wechat/alipay 银行流水核对）| ✅ | ❌ | ❌ | ❌ | ✅ 本校区 | ❌ |
| **标记对账异常**（v3.6 起三种支付方式都支持）| ✅ | ❌ | ❌ | ❌ | ✅ 本校区 | ❌ |
| **对账异常三出口处理**（v3.4 wechat/alipay；v3.6 扩展到 offline：重新对账通过 / 金额不符退款 / 确认丢账关闭）| ✅ | ❌ | ❌ | ❌ | ✅ 本校区 | ❌ |
| 退款审批（含 refundType=6 金额不符退款，v3.4）| ✅ | ✅ 本校区 | ❌ | ❌ | ✅ 本校区 | ❌ |
| **使用「运营作废」原因** | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |

---

## 二、⭐ 取消订单完整指南（重点）

### 2.1 何时能取消

✅ **能取消的情况**（v3.0 新增了 2 类守卫）：
- `order.status === 0`（待支付，客户未扣款）
- 且 `order.approvalStatus !== 1`（不是"待审批中"）
- 且 **所有 ClassHour 都未消耗**（`periodRemains === period`）
- 角色拥有 `orders:write` 权限

❌ **不能取消的情况**：
| 拦截条件 | 错误提示 | 解决路径 |
|---|---|---|
| `order.status === 5 && approvalStatus === 3`（v3.1 死锁）| 按钮 disabled + tooltip "审批被拒+客户已扣款，请到「财务管理 / 退款审批」处理退款工单" | 财务到退款审批通过 refundType=5 工单 → Order 自动 5→30 |
| `order.status === 5` 且 `payMethod="offline"`（v3.0；v3.6 三出口扩展）| "订单凭证待对账，请到财务页处理：凭证作废（快捷，回到 status=0）/ 标记异常（进三出口）" | 财务"拒绝凭证（快捷）"→ status=0 → 再取消；或财务「标记异常」→ 三出口 E1/E2/E3 终结订单 |
| `order.status === 5` 且 `payMethod="wechat"`（v3.0）| "订单已通过微信收款，无法直接取消，请走退款流程" | 财务对账通过 5→10 后 → 走退款流程 |
| `order.status === 5` 且 `payMethod="alipay"`（v3.0）| "订单已通过支付宝收款，无法直接取消，请走退款流程" | 同上 |
| `order.status === 10`（已对账）| "已对账订单不能直接取消，请走退款流程" | 走退款审批流（详见 §3）|
| `order.status === 20`（已完成）| 同上（属于"已支付"链路）| 同上 |
| `order.status === 30`（已取消）| "订单已取消，请勿重复操作" | 无需再操作 |
| `order.approvalStatus === 1`（待审批）| "订单待审批中，请等待审批完成后再操作" | 等审批 → 再取消或编辑重提交 |
| **任一 ClassHour 已消耗**（v3.0）| "该订单已开始上课（X 节课时已消耗），请走退款流程而非取消" | 走课时退款（学生详情页 → 课时 tab）|

> 💡 v3.0 之后，订单详情页 status=5 时取消按钮直接 disabled + tooltip 提示，旁边显示"前往财务对账"按钮引导用户去对的地方。
> 💡 v3.1 新增：死锁态 `status=5 && approvalStatus=3` 时按钮变成「前往退款审批」（链接 `/finance?tab=refunds`），banner 文案改为红色「审批被拒 + 客户已扣款」。

### 2.2 取消原因 8 项及其约束

| code | 中文 label | 谁可选 | 备注最少字数 | Badge 颜色 |
|---|---|---|---|---|
| `customer_request` | 客户主动放弃 | 所有 orders:write 角色 | 2 字 | 灰（客户类）|
| `course_mismatch` | 课程不合适 | 所有 orders:write 角色 | 2 字 | 灰（客户类）|
| `price_objection` | 价格异议 | 所有 orders:write 角色 | 2 字 | 灰（客户类）|
| `duplicate` | 重复下单 | 所有 orders:write 角色 | 2 字 | 灰（客户类）|
| `payment_timeout` | 支付超时 | **仅系统**（Phase 2 cron 自动写入）| - | 蓝（系统类）|
| `approval_rejected` | 审批未通过 | **仅系统**（审批流自动回写）| - | 蓝（系统类）|
| `operational_void` | **运营作废** | **仅 super_admin / campus_admin** | **≥10 字**（强制详细说明）| 橙（警示）|
| `other` | 其他 | 所有 orders:write 角色 | **≥10 字**（强制详细说明）| 灰（客户类）|

**校验顺序**（前后端双重）：
1. **前端 Dialog**：`getVisibleReasonsForRoles(roles)` 过滤 RadioGroup 选项
2. **前端 Zod**：`cancelOrderSchema.superRefine` 按 reasonCode 校验备注字数
3. **后端 API**：`isReasonAllowedForRoles(reasonCode, ctx.roles)` 兜底（即使绕过前端也拦死）

### 2.3 取消后对各实体的影响（实体走向地图）

下面是订单 status=0 → 30 时**每个相关实体**的走向：

#### 🟢 Coupon（优惠券）
```
取消前：status=2（已使用）, orderId=订单A, dealTime=YYYY-MM-DD
   ↓
取消后：status=1（待使用）, orderId=null, dealTime=null
```
- **学生体验**：优惠券**回到我的钱包**，可下次再用
- **金额影响**：**无真钱往来**，只是权益归还
- **可见性**：取消后立即在学生小程序"我的优惠券"列表里重新出现

#### 🟢 PromotionCode（优惠码）
```
取消前：status=2, orderId=订单A, studentId=学生X, dealTime=YYYY-MM-DD
   ↓
取消后：status=1, orderId=null, studentId=null, dealTime=null
```
- 释放回码池，**任何符合条件的人**都可以再用（包括原学生）
- 业务注意：如果是限量码，可能在取消的瞬间被他人抢走

#### 🟡 Deposit（定金）⚠️ **关键，最容易踩坑**
```
取消前：status=2（已抵扣）, appliedOrderId=订单A, appliedAt=YYYY-MM-DD
   ↓
取消后：status=1（可用）, appliedOrderId=null, appliedAt=null
```
- **学生定金账户**：余额回到"可用"状态，**可下次抵扣到新订单**
- **现金流向**：**钱仍在公司账户，没有退到学生银行卡** ❌❌❌
- **业务后果**：客户取消订单后**定金不会自动退现**
- 如需现金退款 → **必须**到学生详情页"定金 tab" → 申请退款 → 财务审批 → 走 Refund 流程

> 💡 **取消订单时如果释放了定金，前端会显示橙色警告框 + 8 秒 toast 提示，明确告知用户"定金留在系统作可用余额，要退现请走单独流程"。**

#### 🟢 Payment（待支付的支付单）
```
取消前：status=0（待支付）, payMethod=wechat/alipay/offline, ...
   ↓
取消后：status=30（已关闭）, 其他字段冻结作审计
```
- 微信/支付宝二维码作废，扫码也付不进来
- 线下凭证作废（不算"已退款"，区别于 status=20）
- **不删除记录**：完整保留 channelOrderNo / proofImages 等字段供审计

#### 🟢 Order（订单本身）
```
取消前：status=0
   ↓
取消后：
  status=30,
  cancelledAt=now(),
  cancelReasonCode=（8 项之一）,
  cancelReason=（操作员填写的备注）,
  cancelledById=（操作员 userId；系统自动取消时为 null）
```

#### ⚪ OrderItem / OrderItemPeriod / Agreement
**完全不动** — 保留作历史快照。已取消订单的合同 PDF 仍可下载查看。

#### 🟢 ClassHour / ClassHourLedger（v3.0 新规则）
```
取消前：N 个 ClassHour 记录 + 对应 Ledger
   ↓ 守卫：任一 periodRemains < period → 报错"已开始上课"，禁止取消
   ↓ 全部未消耗 →
取消后：ClassHour 全删 + Ledger 全删（同事务）
```
- **学生体验**：课时账户**完全消失**（理论上学生从未上过课，应当如此）
- 之所以不软删而是真删：避免被错当成"可消课"账户进入排课列表
- audit log metadata 记录 `recycledClassHourIds` + `recycledClassHourCount`，必要时可重建

#### ⚪ OrderApproval（审批单）
**Phase 1 不动** —— 实际上 cancelOrder 入口已拦住"待审批中"的订单，所以走到这里 OrderApproval 要么不存在，要么 status 已经是 2/3。

#### ✅ OrderStatusLog（审计日志）⭐ **必写一条**
```sql
{
  orderId: '订单A',
  fromStatus: 0,
  toStatus: 30,
  reasonCode: 'customer_request',
  reason: '学生家长说改主意了',
  operatorId: 'usr_xxxxx',  -- 系统自动取消时为 null
  metadata: {
    -- ID 列表
    releasedCouponIds: ['coupon_aaa', 'coupon_bbb'],
    releasedPromotionCodeIds: [],
    releasedDepositIds: ['deposit_ccc'],
    closedPaymentIds: ['pay_ddd'],
    -- 金额聚合（分）
    releasedCouponAmount: 5000,        -- ¥50.00
    releasedPromotionCodeAmount: 0,
    releasedDepositAmount: 100000,     -- ¥1000.00
    closedPaymentAmount: 358000,       -- ¥3580.00
    -- v3.0 新增
    recycledClassHourIds: ['ch_xxx', 'ch_yyy'],
    recycledClassHourCount: 2,         -- 回收的课时账户数
    mode: 'soft_freeze' | 'hard_release', -- Phase 2 软冻结 / Phase 1 硬释放
  },
  createdAt: now()
}
```
**审计写入失败 = 整事务回滚** —— 永远不会出现"订单取消了但日志丢失"的情况。

### 2.4 ⭐ 钱的具体走向（最关键）

下面分**真钱场景**和**虚拟权益场景**详细说明。

#### 场景 A：纯虚拟权益（最常见）
学生用了 1 张 ¥50 优惠券 + 输了 1 个 ¥30 优惠码 → 下单 ¥1000 → 实付 ¥920 待支付 → 取消订单：

| 实体 | 取消前 | 取消后 | 钱去哪了 |
|---|---|---|---|
| Coupon ¥50 | 已使用 | 可用 | 还给学生钱包，**下次可再用** |
| PromotionCode ¥30 | 已使用 | 可用 | 释放码池 |
| Payment ¥920 | 待支付 status=0 | 已关闭 status=30 | **从未到账，无资金往来** |

**结论**：取消订单**完全没有真钱流动**，纯权益还原。

#### 场景 B：用了定金（⚠️ 易踩坑）
学生交了 ¥1000 定金 → 抵扣到订单 → 实付差额 ¥4000 待支付 → 取消订单：

| 实体 | 取消前 | 取消后 | 钱去哪了 |
|---|---|---|---|
| Deposit ¥1000 | 已抵扣 | 可用 | **钱留在系统**，学生定金账户余额回到 ¥1000 |
| Payment ¥4000 | 待支付 status=0 | 已关闭 status=30 | 从未到账，无资金往来 |

**关键**：
- 学生**钱包视角**：定金 ¥1000 仍在
- 学生**银行卡视角**：**没收到任何退款**
- 业务/客服**必须明确告知**：要退现金需要走"申请定金退款" → 财务审批 → 走 Refund 流程

#### 场景 C：已对账订单（取消按钮被拦死）
学生已付 ¥5000 + 财务对账通过 → 想取消：

```
点击"取消订单"
  ↓
后端校验：order.status === 10
  ↓
返回错误：「已对账订单不能直接取消，请走退款流程」
  ↓
正确路径：
  ① 销售/前台 → 学生详情页 → 课时账户 / 定金 → 申请退款
  ② 财务/校管 → 审批退款单
  ③ Refund.status: 0=记账中 → 10=已打款（Phase 2 接 SDK 后才真打款）
  ④ Payment.status: 10 → 20=已退款
```

#### 场景 D：⭐ status=5「已支付待对账」 — v3.0 新增

学生扫了码或上传了凭证，钱在渠道方手上但还没结算到公司银行账户：

| 支付方式 | 客户端视角 | 系统状态 | 公司银行账户 |
|---|---|---|---|
| 第三方（offline） | 已扫码扣款 / 已刷卡 | Order.status=5, **Payment.status=5**（v3.3 起对齐）+ reviewStatus=1, payMethod=offline | T+1 才到账 |
| 微信支付 | 已扫码完成 | Order.status=5, Payment.status=10 + reviewStatus=1, payMethod=wechat | T+1 才结算 |
| 支付宝 | 已扫码完成 | Order.status=5, Payment.status=10 + reviewStatus=1, payMethod=alipay | T+1 才结算 |

> **Payment.status 三路径设计差异**（v3.3 起）：第三方 5（财务凭证审核中）与微信/支付宝 10（渠道方已扣款）的差异保留——前者钱在客户/中介手上、要财务核对凭证；后者钱已经在渠道方账户、财务做的是对账确认。但**两者对客户/财务的语义都是"已支付待对账"**，所以 Order.status 都是 5、财务管理页 Badge 文案都是「已支付待对账」。财务审核/对账通过后两者都到 Payment.status=10。

**点"取消订单"** → 后端按 payMethod 给不同提示：
- offline → 引导到财务页两条路径之一：
  - **快捷**「作废凭证」（reviewOfflinePayment reject → 5→0）→ 再走 status=0 的取消流程（仅凭证一眼错时用）
  - **标记异常**（v3.6 新）→ 进三出口（E1 重新对账通过 / E2 金额不符退款 refundType=6 / E3 确认丢账关闭）
- wechat/alipay → 引导走退款流程（钱已被渠道方收走，不能反悔，必须等 5→10 后真退）或财务「标记异常」走三出口

**为什么不能直接 5→30**？
- 钱实际可能在 T+1 到账，cancelOrder 让 Payment.status=30 后财务月报不统计 → 银行流水多 ¥3198 但系统这笔钱凭空消失 → 账实不符
- 即便钱当天没到账（如客户撤销支付），也应该走"凭证作废"路径让财务知情，不能销售单方面 30

#### 场景 E：⚠️ "对账异常" 标记 + 三出口处理（v3.0 标记 wechat/alipay / v3.4 wechat/alipay 三出口 / v3.6 扩展到 offline）

**第一步：标记异常**（v3.0 + v3.6）

罕见情况：渠道方说收款成功 / offline 凭证看似真实，但财务对账时发现公司银行账户没收到 / 金额对不上。

```
财务页 → 该 Payment 行 → 点"标记对账异常"按钮
  ↓
后端：Payment.reviewStatus = 1 → 3（对账异常）
  Order.status 维持 5（不回退）
  Payment.status 维持 5（offline）/ 维持 10（wechat/alipay）
  写 OrderStatusLog reasonCode="reconcile_anomaly"
  写 Outbox payment.reconcile_anomaly → 通知运营介入
```

- **不回退 Order.status** 因为已"看似收款"，必须人工去对应渠道方/银行核实，而不是简单回退订单
- 与 offline 「凭证拒绝（作废）」快捷路径不同：作废 → Payment 5→30 + Order 5→0；标记异常 → Payment/Order 都维持 5
- **v3.6 起 offline 也支持标记异常**——「拒绝凭证（作废）」快捷路径仅在凭证一眼是错时使用；模糊或可能真实但金额/到账存疑时用「标记异常」进三出口

**第二步：三出口处理**（v3.4 / v3.6 / v3.6.1）

财务到对应渠道方商户后台（wechat/alipay）或银行流水（offline）核实实际到账情况后，按真实情况在弹窗中选择：

> **v3.6.1 UX**：点完「标记对账异常」后弹窗**不再关闭**，立即切换到下面三按钮面板（顶部红 banner「对账异常 — 待处理」+ 历史标记段显示「（刚刚）」）。如果中途关了弹窗，回「财务管理 / 对账」找到该 Payment 行（reviewStatus=3）→ 点详情/审核重新打开同样会显示三按钮面板。

##### E1 出口「重新对账通过」— 误判（最高频）

财务先前看错流水号 / T+1 还没到导致误判，钱其实已到公司账户。

```
对账弹窗 → 点「重新对账通过」→ 填说明 → 确认
  ↓
API：POST /api/payments/[id]/reconcile/reapprove { reviewComment }
  ↓ service: reapproveReconcileAnomaly
  - Payment.reviewStatus: 3→2，reviewComment="重新对账通过：xxx"
  - Payment.status:
      · wechat/alipay：维持 10（已收款）
      · offline（v3.6 新）：5→10 + 写 successTime + channelCode=offline_${subChannel}
  - Order.status: 5→10（双通过检查 + 课时生成幂等 + activatePendingTransfers）
  - 写 OrderStatusLog reasonCode="reconcile_reapprove"
```

##### E2 出口「金额不符退款」— 少收/多收，退给客户（refundType=6）

到账金额与订单价对不上（手续费扣除 / 客户付错金额 / 多收）。系统不在内部"修补"差额，统一**全额退给客户**，让销售决定后续是否重新下单。

```
对账弹窗 → 点「金额不符退款」→ 输入实付金额（元）+ 说明 → 二级确认
  ↓
API：POST /api/payments/[id]/reconcile/mismatch-refund
       { actualAmount: <分>, reviewComment }
  ↓ service: createReconcileMismatchRefund
  - 守卫：reviewStatus=3 + Order.status=5 + ClassHour 未消耗
        + Payment.status 按 payMethod 分支（offline=5 / wechat/alipay=10，v3.6 起）
        + 同 paymentId 无 pending refundType=6 工单（幂等）
        + actualAmount !== payment.price（等值时报错"请走重新对账通过"）
  - Payment.reviewStatus: 3→2，reviewComment="金额不符（实到 X / 应付 Y）：..."
  - Payment.status:
      · wechat/alipay：维持 10（等审批通过才 10→20）
      · offline（v3.6 新）：维持 5（等审批通过才 5→20）
  - Order.status: 维持 5（等审批通过才 5→30）
  - 建 Refund(refundType=6, refundPrice=actualAmount, approvalStatus=0,
            plan.mode="reconcile_mismatch",
            plan.delta=payment.price-actualAmount)
  - 写 OrderStatusLog reasonCode="reconcile_mismatch_refund_pending"
  - 写 Outbox payment.reconcile_mismatch_refund_created
  ↓
财务到「财务管理 / 退款审批」点「通过」该 refundType=6 工单
  ↓ service: approveReconcileMismatchRefund
  - 前置：财务到渠道方商户后台（wechat/alipay）或线下渠道（offline）**原路退还 actualAmount** 给客户
  - 守卫 expectedPaymentStatus = isOffline ? 5 : 10（v3.6）
  - Payment.status: → 20（已退款；offline 5→20 / wechat/alipay 10→20）
  - Order.status: 5→30 + cancelReasonCode="reconcile_mismatch_refunded"
  - ClassHour 全回收 + Ledger 全删
  - 释放 Coupon / PromotionCode / Deposit（硬释放，与 cancelOrder Phase 1 一致）
  - Refund.approvalStatus: 0→1 + status: 0→10
  - 写 OrderStatusLog + Outbox order.cancelled
```

**plan.delta 语义**：`payment.price - actualAmount`。>0 = 少收（如订单 ¥100 实到 ¥80，delta=20），<0 = 多收（如订单 ¥100 实到 ¥120，delta=-20）。退款金额 = 实到 actualAmount（公司收到多少退多少，不是退差额）。

##### E3 出口「确认丢账并关闭」— 渠道方确认未到账

财务到渠道方商户后台确认渠道方退回 / 拒结算，公司根本没收到钱。

```
对账弹窗 → 点「确认丢账并关闭」→ 填说明 → 二级确认（不可撤销）
  ↓
API：POST /api/payments/[id]/reconcile/close-lost { reviewComment }
  ↓ service: closeReconcileLost
  - 守卫：同 E2（不再要求建 Refund，本路径无款可退）
  - Payment.status: → 30（已关闭；reviewStatus 维持 3 作审计标记）
      · wechat/alipay：10→30
      · offline（v3.6 新）：5→30
  - Order.status: 5→30 + cancelReasonCode="reconcile_lost"
  - ClassHour 全回收 + 释放 Coupon/PromotionCode/Deposit（与 cancelOrder Phase 1 一致硬释放）
  - 写 OrderStatusLog reasonCode="reconcile_lost"
  - 写 Outbox payment.reconcile_lost
```

⚠️ **审慎使用**：操作不可撤销。若误判（其实钱已到账），后续无法回滚为 Order=10，必须人工 SQL + 重新下单。仅在已核实公司**确实未收到**款时使用。

##### 三出口对照速查（v3.6 含 offline 分支）

| 出口 | 真实情况 | Payment.status（wechat/alipay）| Payment.status（offline，v3.6 新）| Payment.reviewStatus | Order.status | 是否建 Refund | 钱去哪 |
|---|---|---|---|---|---|---|---|
| E1 重新对账通过 | 钱已到账（误判）| 维持 10 | **5→10**（推进到已收款）| 3→2 | 5→10 | ❌ | 留公司账户 |
| E2 金额不符退款（审批通过后）| 钱到了但金额不对 | 10→20 | **5→20** | 3→2 | 5→30 | ✅ refundType=6 | 原路退给客户 |
| E3 确认丢账并关闭 | 钱根本没收到 | 10→30 | **5→30** | 维持 3 | 5→30 | ❌ | 钱本就不在公司账户 |

> offline 还有第四条「快捷路径」**不属于三出口**：「拒绝凭证（作废）」直接 Payment 5→30 + Order 5→0 + reviewStatus=1→2（reject）+ ClassHour 回收（v3.5）。该路径仅在凭证一眼是错时使用——「我误标了异常其实想拒凭证」请联系超管 SQL 修复。

#### 场景 F2：⭐ 审批被拒 + 客户已扣款 → 「审批拒退」refundType=5（v3.1 新增）

**业务情景**：销售提交大额优惠订单 → 进入审批 → 客户在审批人决策前就完成扫码付款（微信/支付宝回调到达，钱已在渠道方）→ 审批人因优惠政策不合规拒绝订单。

**触发链路**：
```
销售建订单（含优惠政策）
  ↓ approvalStatus=1 待审批
客户扫码付款 → 微信/支付宝回调 → Order.status: 0→5, Payment.status=10, ClassHour 此时生成（v3.5）
  ↓
审批人拒绝（rejectOrder）：
  - Order.approvalStatus: 1→3
  - Payment.reviewStatus: 1→3（对账异常）+ reviewComment="订单审批被拒：..."
  - **自动建 Refund(refundType=5)**，approvalStatus=0 待财务审批，refundPrice = payment.price
  - 写 OrderStatusLog reasonCode="approval_rejected_after_paid"
  - 写 Outbox approval.rejected_after_paid（财务告警）
  ↓ Order.status 维持 5，approvalStatus=3 — UI 显示死锁态红 banner
财务到「财务管理 / 退款审批」处理 refundType=5 工单：
  ① 先到对应渠道方（微信/支付宝）商户后台原路退款 ¥X
  ② 回系统点「通过」→
  ③ Payment.status: 10→20（已退款）
  ④ Order.status: 5→30 + cancelReasonCode="approval_rejected_refunded"
  ⑤ ClassHour 全删 + Ledger 全删（守卫：必须全部未消耗）
  ⑥ 释放 Coupon / PromotionCode / Deposit（与 cancelOrder Phase 1 一致硬释放）
  ⑦ Refund.approvalStatus: 0→1 + status: 0→10（已打款记账）
  ⑧ 写 OrderStatusLog + Outbox order.cancelled
```

**为什么必须建工单而不是直接报错**：
- 钱已经在渠道方手上，不退就是侵占客户资金（合规风险）
- 客户实际付款金额 = `payment.price`（不是 `payPrice`，因为优惠政策算错才被拒）
- 不能让财务用 SQL 手工改状态（无审计、易出错）→ 必须有可追溯的退款审批单

**守卫条件（service `approveApprovalRejectedRefund`）**：
| 检查 | 期望 | 失败处理 |
|---|---|---|
| `Refund.refundType` | 5 | 报错"仅审批拒退可走此接口" |
| `Refund.approvalStatus` | 0（待审批）| 报错"仅待审批状态可操作" |
| `Order.status` | 5 | 报错"订单状态不是已支付待对账..." |
| `Order.approvalStatus` | 3 | 报错"订单审批状态不是已拒绝..." |
| `Payment.status` | 10 | 报错"支付单未在已收款状态..." |
| `任一 ClassHour 已消耗` | 全未消耗 | 报错"订单已开始上课，请先按课时退款冲销..." |

**幂等性**：`rejectOrder` 已扣款分支检查 `Refund(paymentId, refundType=5, approvalStatus in [0,1])` 是否存在，存在则不重复建工单（防审批人意外多次拒绝产生重复退款）。

**存量修复脚本**：v3.1 上线前的死锁订单可用 `scripts/repair-approval-rejected-deadlocks.mjs` 一次性补建工单（默认 DRY_RUN，`APPLY=1` 执行）。

#### 场景 F：当前项目特殊说明 ⚠️
- **walletPrice 字段**：Order 表上有这个字段，但**全仓没有任何 wallet 创建/扣减/还原代码**，是占位的 dead code。当前 walletPrice 永远是 0。
- **Refund 真打款未接入**：审批通过后 Refund.status=0（仅记账），**钱并未真退到客户银行卡**。需要财务**手动**线下打款给客户后，再到系统里把 Refund.status 标记为 10。详见 `tasks/todo.md` "TODO：线上退款接入"。
- **Phase 3 后微信/支付宝实际没有真实订单**（生产环境零订单），新逻辑首次产生真实订单后建议对账阶段**全程录屏 + 人工核对**一次。

### 2.5 审计记录解读

详情页"取消记录"卡片展示：

```
┌─────────────────────────────────────────────────┐
│ ❌ 取消记录                                      │
│                                                  │
│ [客户主动放弃]  ·  张三（销售）  ·  2026-05-05 14:30 │
│                                                  │
│ 「学生家长说要换其他机构对比一下」                  │
│                                                  │
│ ⚠️ 释放了 ¥1000.00 定金回到学生账户（仍留在系统作  │
│    可用余额）。如需现金退款到银行卡，请到学生详情页 │
│    「定金」tab 单独发起退款审批。                   │
│                                                  │
│ ▼ 展开副作用快照                                  │
│   关闭的支付单（1 张，¥4000.00）：pay_xxxxxx        │
│   还原的定金（1 笔，¥1000.00）：deposit_xxxxxx       │
└─────────────────────────────────────────────────┘
```

颜色编码：
- **客户类**（灰色 Badge）：customer_request / course_mismatch / price_objection / duplicate / other
- **系统类**（蓝色 Badge）：payment_timeout / approval_rejected
- **运营作废**（橙色 Badge）：operational_void

---

## 三、退款 vs 取消（必懂的边界概念）

| 维度 | 取消订单（Cancel） | 退款（Refund） |
|---|---|---|
| 触发条件 | **`status=0` 唯一**（无客户扣款 + 课时未消耗）| **`status=10`** 单期/整单/课时退；**`status=5 && approvalStatus=3`** 审批拒退（v3.1）；**`status=5 && reviewStatus=3`** 对账金额不符（v3.4）|
| 是否动真钱 | ❌ 完全不动（客户从未扣款）| ✅ 涉及真实资金退还 |
| 审批流 | 不需审批 | 需要审批（finance:write）|
| 是否可逆 | Phase 2 灰度内 15 分钟内可撤销 | 走资金路径，不可逆 |
| 涉及实体 | Coupon/PromotionCode/Deposit/Payment **+ 课时回收**（v3.0） | Refund 表 + Ledger 课时扣减 + OrderItemPeriod.refundedAt；**refundType=5/6 还会 Order 5→30 + 释放 Coupon/PromotionCode/Deposit**（v3.1/v3.4，与 cancel 副作用对齐）|
| 操作入口 | 订单详情页"取消订单"按钮（status=5 时 disable）| 订单详情页"订单项目"区域：**单期退费**（每期）或 **整单退费**（顶部，多期才显示，v3.0）；**审批拒退**由 rejectOrder 自动建（v3.1）；**金额不符退款**由财务在对账弹窗「金额不符退款」按钮建（v3.4）|
| 发起权限 | orders:write（销售/校管/前台/超管）| orders:write（同左，v3.0 统一）；refundType=5 由系统自动建；refundType=6 由财务 finance:write 建 |
| 审批权限 | 无需审批 | finance:write（财务/超管）|
| status=5 的处理 | offline → 财务「作废凭证」5→0 → 再取消 **或** 财务「标记异常」走三出口（v3.6）；wechat/alipay → 必须先对账到 10 再走退款 **或** 财务「标记异常」走三出口；**`approvalStatus=3` 死锁走 refundType=5**（v3.1）；**`reviewStatus=3` 走 E1/E2/E3 三出口**（v3.4 wechat/alipay + v3.6 offline，详见 §2.4 场景 E）| `approvalStatus=3` → 审批拒退（v3.1）；`reviewStatus=3` → 三出口处理（v3.4 + v3.6），E1 路径回到对账主流；E2/E3 路径终结订单 |
| status=10 + 已消耗课时的处理 | ❌ 不能取消（强制走退款）| ✅ 退款是唯一选择 |
| 完成时间 | 立即 | 审批 + 财务线下打款（接 SDK 后自动）|

**refundType 全枚举（v3.4）**：
| refundType | 名称 | 触发场景 | 入口 |
|---|---|---|---|
| 0 | 金额直退 | 旧流程占位 | 历史数据 |
| 1 | 按课时 FIFO | 已对账 + 已部分消耗 | 学生详情页 → 课时 tab |
| 2 | 按期退（整期）| 已对账 + 该期未消耗 | 订单详情页"订单项目" → 期级"退费"按钮 |
| 3 | 整单退（多期 SKU）| 已对账 + 多期 + 未消耗或谈判退 | 订单详情页"订单项目"卡片右上角"整单退费"按钮 |
| 4 | 转期差价退款 | 春秋→寒暑 downgrade 自动建 | 转期流程自动 |
| 5 | **审批拒退**（v3.1）| **审批被拒 + 客户已扣款** | rejectOrder 自动建（销售/审批人/财务都无需手动发起）|
| 6 | **对账金额不符退款**（v3.4）| **对账异常 + 金额对不上订单价** | 财务对账弹窗 reviewStatus=3 时点「金额不符退款」按钮（详见 §2.4 场景 E2）|

**最容易混淆的两个口径**：

🔥 "客户说要取消订单" — 必须先问清楚：
- "您是想**还没付钱就取消**吗？" → 走 §2 取消流程
- "您是想**把已经付的钱退回来**吗？" → 走退款流程

🔥 "订单显示已取消，但客户说没收到退款" — 几种可能：
- 客户当时**没付过钱**（status=0 时取消）→ 本来就没钱可退，问题不存在
- 客户付过定金，定金被释放回账户 → 钱在系统里，需走单独退款
- 客户付过订单全款 → 订单根本走不到 cancel，应该是有 Refund 单在审批中或卡住

---

## 四、各角色操作 SOP

### 4.1 销售（sales）/ 前台（receptionist）

**日常职责**：
- 创建订单（自己/本校区客户）
- 协助客户完成支付
- 处理客户反悔取消（status=0 时）
- 申请退款（status=10 时，转交财务/校管审批）

**取消订单 SOP**：
1. 进入订单列表 → 找到 status=0 的目标订单
2. 点击右侧"取消订单"按钮（红色 X 图标）
3. 弹出 Dialog：
   - 选取消原因（5 选 1：客户主动放弃 / 课程不合适 / 价格异议 / 重复下单 / 其他）
   - 填写具体备注（前 4 项 ≥2 字，"其他" ≥10 字）
   - 输入 `CANCEL` 大写字母确认
   - 点"确认取消"
4. **看 toast 提示**：
   - 普通取消 → "订单 OXX 已取消"
   - 释放定金 → "订单 OXX 已取消，释放 ¥X 定金到学生账户"（橙色，8 秒）
5. **如果释放了定金**且客户要现金退款 → 提示客户：到学生详情页"定金 tab"申请退款（不是订单层面）

**误操作怎么办**：
- ⏳ Phase 2 上线后：取消后 15 分钟内 toast 显示"撤销"按钮，点一下即可恢复
- 当前（Phase 1.5）：误取消后只能**联系校管/超管，让他们用"运营作废"取消该订单 + 重新创建一个相同订单**

**禁忌**：
- ❌ 不要选"运营作废"原因（系统会拒绝，因为权限不够）
- ❌ "其他"原因下不要敷衍写"取消"两字（强制 ≥10 字，写不够提交不了）
- ❌ 不要试图"删除"订单（订单永远不删除，只能取消）

**退费 SOP（v3.0 新）**：

详见 § 十「退费操作完整指南」。简要：
1. **前提**：`order.status === 10`（已对账）；status=5 退费按钮被 disable
2. **单期退费**（每期独立按钮）：仅未消耗的期可退；已消耗 disabled
3. **整单退费**（"订单项目"卡片顶部按钮，多期 + status=10 才显示）：一键退多期，可输入与家长谈判后的实际金额；多退（actual > theoretical）需 OVER 确认 + 仅超管/校管可批
4. 提交后 → 财务审批 → 通过/拒绝 → 通过则课时清零、Ledger 写入、Order.status 维持 10

### 4.2 校区管理员（campus_admin）

**额外职责**（在销售/前台之上）：
- 审批本校区订单
- 跨销售管理订单（其他销售忙不过来时代为操作）
- **使用「运营作废」原因**修复脏数据

**「运营作废」使用场景**（**仅限以下情况**）：
- 销售测试时手滑创建了真订单
- 价格录入错误，需要作废重建
- 客户实际未到店但系统里录入了订单
- 旧数据迁移产生的孤儿订单
- 误关联了错误学生

**「运营作废」使用规范**：
1. 选 reasonCode = "运营作废"
2. **备注必须 ≥10 字**且**详细说明**：
   - ❌ 反例："数据错误"（太笼统）
   - ✅ 正例："销售在演示系统时误创，客户实际未到店，需作废"
   - ✅ 正例："SKU 价格写成 ¥3580 应为 ¥3850，本单作废后重新下单"
3. 输 `CANCEL` 确认提交
4. **后续动作**：如果该取消是为了重建订单，请**立即重新创建**正确的订单，避免漏单

**审批 SOP**：
- 通知中心 / 订单列表过滤 approvalStatus=1
- 进订单详情查看 → 通过 / 拒绝
- 拒绝时务必写清审批意见（销售依据此意见编辑重提交）

### 4.3 财务（finance）

**核心职责（v3.1 升级版）**：
- **三种支付方式统一对账**（v3.6 起三方式都有「标记异常→三出口」入口）：
  - offline → 看凭证图片 + 校验金额 → **通过**（5→10）/ **拒绝凭证**（快捷，5→0，仅凭证一眼错时用）/ **标记异常**（v3.6 新，进三出口）
  - wechat → 看渠道流水号（transaction_id）→ 到微信商户后台核对到账 → **通过** / **标记异常**（进三出口）
  - alipay → 看渠道流水号（trade_no）→ 到支付宝商户后台核对到账 → **通过** / **标记异常**（进三出口）
- **退款审批**（Refund 单，含 5 种 refundType — 1 按课时 / 2 按期 / 3 整单 / 4 转期差价 / **5 审批拒退**（v3.1））
- 财务报表对账（v3.0 引入"在途资金"看板，见 §9.3）
- **审批拒退处理**（v3.1）：从订单详情死锁态红 banner 进入 → 找到对应 refundType=5 工单 → 先到商户后台原路退款 → 再点"通过"

**财务页操作入口**：
1. 财务管理 → 支付管理 Tab
2. 顶部"在途资金"看板：实时显示三种支付方式的待对账总数 + 金额（按校区）
3. **退款审批 Tab**（v3.1 增强）：按 plan.mode 自动渲染不同徽章
   - `按课时`（refundType=1）— 灰色徽章 + FIFO 扣减计划
   - `整单退`（refundType=3）— 红色徽章 + 每期明细 + 理论值/实际值/差额
   - `审批拒退`（refundType=5）— **红色高亮徽章** + 显示原订单号 / 支付方式 / 渠道单号 / 审批拒绝理由
   - 转期差价（refundType=4）单独流程，不在此 Tab
4. URL 参数支持（v3.1）：`/finance?tab=payments|refunds|supervise` 可直接定位 Tab，外部链接（如订单详情页"前往退款审批"按钮）会用 `?tab=refunds`
3. 列表 → 看 reviewStatus=1 的支付单 → 点"对账"按钮
4. 弹出对账弹窗（v3.6 三按钮版）：
   - offline 行 → 看凭证图 → **通过** / **拒绝凭证（快捷）** / **标记异常**（输入审核意见）
   - wechat/alipay 行 → 复制渠道流水号去对方商户后台核对 → **通过** / **标记异常**（输入说明）
   - 三方式 reviewStatus=3 时 → 弹窗显示三出口处理面板（重新对账通过 / 金额不符退款 / 确认丢账并关闭）

**关键报表口径** ⭐（v3.0 修正）：

```sql
-- 月度营收（已对账完成的订单总额）
SELECT SUM(payPrice) FROM orders WHERE status = 10
  AND payTime BETWEEN '月初' AND '月末';

-- 月度在途资金（v3.0 新增 — 已收款待对账）
SELECT
  COALESCE(p."payMethod", 'unknown') AS 支付方式,
  COUNT(*) AS 订单数,
  SUM(o."payPrice") / 100.0 AS 金额元,
  MIN(o."payTime") AS 最早进入待对账时间
FROM orders o
LEFT JOIN payments p ON p."orderId" = o.id
WHERE o.status = 5 AND o."deletedAt" IS NULL
GROUP BY p."payMethod";

-- 月度退款（曾收过钱后退的）
SELECT SUM(refundPrice) FROM refunds WHERE status = 10  -- 已打款
  AND approvedAt BETWEEN '月初' AND '月末';

-- 月度取消单（无资金往来 — 取消时客户从未扣款）
SELECT COUNT(*) FROM orders WHERE status = 30
  AND cancelledAt BETWEEN '月初' AND '月末';

-- 取消单释放金额聚合（仅审计用，不进收入/退款口径）
SELECT
  SUM((metadata->>'closedPaymentAmount')::int)        AS 关闭支付单总额,
  SUM((metadata->>'releasedDepositAmount')::int)      AS 释放定金总额,
  SUM((metadata->>'releasedCouponAmount')::int)       AS 释放优惠券总额,
  SUM((metadata->>'recycledClassHourCount')::int)     AS 回收课时账户总数
FROM order_status_logs
WHERE "toStatus" = 30
  AND "createdAt" BETWEEN '月初' AND '月末';
```

⚠️ **绝对不能混淆的口径**：
- `Order.status = 5` = **在途资金**（客户已扣款，公司账户未到账，T+1 对账中）→ **不进营收口径**，单独"在途资金"看板
- `Order.status = 10` = 已对账营收
- `Payment.status = 0`（待支付，仅 wechat/alipay 创建未支付）= 不进任何统计
- `Payment.status = 5`（**v3.3 起，仅 offline 凭证审核中**）= 在途资金，与 Order.status=5 一一对应
- `Payment.status = 10`（已支付/已对账）= 营收口径
- `Payment.status = 20`（已退款）= 真退款金额
- `Payment.status = 30`（已关闭）= **不是退款**，是订单取消时关闭的支付单，**不进退款统计**
- v3.0 后 `Payment.status = 20` 还可能是"取消订单后晚到回调"的兜底（极罕见 — 见 §9.4）
- 历史脏数据检查：
  ```sql
  -- 检查是否有"已关闭但被误算成已退款"的支付单
  SELECT count(*) FROM payments
   WHERE status = 20
     AND id NOT IN (SELECT "paymentId" FROM refunds WHERE "paymentId" IS NOT NULL);
  -- 结果应该 = 0（Phase 1 部署后立即查一次）
  ```

**退款审批注意**：
- 当前 Refund 真打款 SDK **未接入**，审批通过后仅 status=0（记账）
- 财务必须**手动线下转账给客户**，再回系统把 Refund.status=10
- Phase 2 接入后会自动调微信/支付宝退款 API

### 4.4 超级管理员（super_admin）

**全局权限**，覆盖以上所有角色。

**特有职责**：
- 跨校区数据修复（可用「运营作废」处理任何校区订单）
- 审计日志全表查询
- 异常排查（取消量异常、Outbox 死信队列等）

**审计查询模板** —— 当客户投诉"我没说要取消啊"时：

```sql
SELECT
  o.no AS 订单号,
  s.name AS 学生,
  c.name AS 校区,
  osl.fromStatus AS 取消前状态,
  osl.reasonCode AS 原因码,
  osl.reason AS 详细备注,
  u.nickname AS 操作人,
  osl.createdAt AS 取消时间,
  osl.metadata AS 副作用快照
FROM order_status_logs osl
JOIN orders o ON osl.orderId = o.id
JOIN students s ON o.studentId = s.id
JOIN campuses c ON o.campusId = c.id
LEFT JOIN users u ON osl.operatorId = u.id
WHERE o.no = 'O20260505XXXXXX'  -- 客户提供的订单号
  AND osl.toStatus = 30
ORDER BY osl.createdAt DESC;
```

### 4.5 教师（teacher）

教师**不直接操作订单**，仅有以下场景会接触订单信息：
- 班级学员名单（间接关联订单的 ClassHour）
- 学员的课时余额（来自 ClassHour）

教师**不能**：取消订单、查看价格细节、申请退款。

---

## 五、常见问题排查

### 🔥 Q1：客户说我已支付，但订单显示「待支付」
**排查步骤**：
1. 进订单详情页看 Payment 区块
2. 检查 `Payment.reviewStatus`：
   - `1=待审核` → 让财务审核线下凭证
   - `3=审核拒绝` → 让客户重新提交凭证（点"重新提交凭证"按钮）
3. 检查 `Payment.status`：
   - `0=待支付` → 客户实际没付（仅 wechat/alipay 创建后未扫码的场景）
   - `5=已支付待对账`（v3.3 起，仅 offline）→ 客户已上传凭证，财务正在核对
   - `30=已关闭` → 之前的二维码过期/被关闭，让客户重新点"去支付"生成新二维码
4. 微信/支付宝场景：让客户提供支付截图（含订单号），到财务对账

### 🔥 Q2：取消订单后客户问"我的定金为什么没退到银行卡？"
**正确解释**：
> "您的定金 ¥X 已经从订单里释放回您的账户，目前显示为「可用」状态，您可以下次抵扣其他订单。如果您希望现金退到银行卡，需要单独提交退款申请，由财务审批后退款（约 1-3 个工作日）。"

**操作引导**：到学生详情页"定金 tab" → 申请退款 → 财务审批

### 🔥 Q3：优惠券显示「已使用」但订单已取消
**根因**：cron 没释放 `pendingReleaseAt` 标记的优惠券（Phase 2 撤销窗口启用后才有此问题）

**Phase 1 不会出现**：当前所有取消都是立即真释放。

**Phase 2 排查**（上线后）：
```sql
-- 查找所有过期未释放的冻结优惠券
SELECT * FROM coupons
 WHERE pendingReleaseAt IS NOT NULL
   AND pendingReleaseAt < NOW() - INTERVAL '15 minutes';
```
如果有结果 → cron `release-pending` 没跑，需要 SSH 重启 app-claude 容器。

### 🔥 Q4：销售误点取消，怎么恢复？
**Phase 1.5 当前**（无撤销）：
1. 联系校管/超管
2. 校管用"运营作废"原因取消该（已 status=30）订单 — 等等，这操作其实毫无意义因为订单已经 status=30
3. **真正的恢复路径**：直接**重新创建**一个订单，沿用原学生 + 原 SKU
4. 备注里写明"原订单 OXX 因销售误操作取消，本单为重建"

**Phase 2 上线后**：取消后 15 分钟内 toast 点"撤销"即可，无需重建。

### 🔥 Q5：审批中的订单为什么不能取消？
**业务逻辑**：审批人正在看的订单不应该被销售单方面取消（避免审批人通过审批后才发现订单已经没了）。

**正确流程**：
1. 销售联系审批人（campus_admin/super_admin）
2. 让审批人**拒绝**此订单（写明拒绝原因"销售要求取消"）
3. 拒绝后 approvalStatus=3，销售可以选择：
   - 编辑重提交（修正问题后再走审批）
   - 取消订单（彻底放弃）

### 🔥 Q7（v3.0）：客户说"我已经付款了，订单为什么显示 '已支付待对账'？"
**正确解释**：
> "您的支付已经成功扣款，目前钱在 [微信/支付宝/银行] 平台，按结算规则会在 T+1 个工作日转到我们公司账户。我们的财务核对到账后，订单状态会变成「已对账」。这期间课时账户已经生成，您可以正常预约和上课，不影响任何业务。"

**操作要点**：
- offline 路径：销售可在订单详情页看到"凭证待审核" Badge，财务页可以看到对账列表
- 微信/支付宝路径：财务每天 T+1 后到对方商户后台核对到账后点"通过"

### 🔥 Q8（v3.0）：客户说"我刚扫码付了钱，怎么订单还是不能取消？"
**业务原因**：
- 扫码成功 = 钱已经在渠道方手上 = Order.status=5
- v3.0 严禁 status=5 直接取消（避免账实不符）

**正确路径**：
- offline → 销售联系财务，让财务在对账页"拒绝（作废凭证）"该 Payment（含说明客户实际未支付/凭证错误）→ 订单回到 status=0 → 销售再点取消
- 微信/支付宝 → 钱已被渠道方收走，必须等财务对账通过到 status=10，然后走退款流程（不可"取消"）

### 🔥 Q9（v3.0）：取消订单后客户说"我课时账户怎么没了？"
**正确解释**：
> "您的订单已取消，对应的课时账户已自动回收。如果您想重新报名，请联系销售重新下单。"

**业务正确性**：
- v3.0 取消未支付订单时未消耗课时**全删**是正确行为（订单不存在了，课时账户也不应该挂在学生名下）
- 如果学生已经消耗过课时 → 系统会拒绝取消（要求走退款）
- 误回收应急方案：从 OrderStatusLog.metadata.recycledClassHourIds 找回 ID，按金额/期数重建（极罕见情况，见 §6 业务数据回滚）

### 🔥 Q10（v3.0）：取消已支付订单的微信/支付宝回调晚到怎么办？
**业务情景**：
- 极罕见：销售刚取消订单 → 客户同一秒扫码付款成功 → 微信回调晚 30 秒到达
- 系统行为：
  - 不"复活"订单（Order.status 维持 30）
  - Payment.status 标 20（已退款待财务介入）
  - 写 OrderStatusLog `reasonCode="delayed_callback_after_cancel"`
  - Outbox 触发 `payment.callback_after_cancel` → 控制台 ALERT 日志（告警停留日志级，docker logs 可查）

**财务必须做**：
- 收到工单后到对应渠道方商户后台**主动发起退款**（钱已被渠道方收走）
- 退款完成后系统记录 Refund 单（status=10）

**查询晚到回调事件**：
```sql
SELECT o.no, osl."metadata", osl."createdAt"
FROM order_status_logs osl
JOIN orders o ON o.id = osl."orderId"
WHERE osl."reasonCode" = 'delayed_callback_after_cancel'
  AND osl."createdAt" > NOW() - INTERVAL '30 days';
```

### 🔥 Q11（v3.1）：客户已付款但订单显示「审批被拒 + 客户已扣款」（红 banner）怎么处理？

**业务情景**：销售提交了带优惠政策的订单 → 客户在审批人决策前就完成扫码付款 → 审批人拒绝订单。订单卡在 `status=5 + approvalStatus=3 + Payment.reviewStatus=3` 死锁态。

**正确处理路径**（v3.1）：
1. 销售/客户看到红 banner「审批被拒+客户已扣款」+ 按钮「前往退款审批」
2. 财务（或 super_admin/campus_admin）点按钮跳转 `/finance?tab=refunds`
3. 在退款审批列表找到对应 `refundType=5` 工单（红色高亮徽章「审批拒退」+ 原订单号）
4. 财务**先到微信支付商户后台 / 支付宝商户后台**搜索 `channelOrderNo`（弹窗显示）→ 发起**原路退款**给客户银行卡 / 微信钱包
5. 等渠道方退款成功（一般 1-3 个工作日）
6. 回系统点弹窗「通过」按钮 → 系统自动：
   - Order.status: 5→30（已取消，cancelReasonCode="approval_rejected_refunded"）
   - Payment.status: 10→20（已退款）
   - ClassHour 全删 + Ledger 全删
   - 释放 Coupon / PromotionCode / Deposit
   - Refund.approvalStatus=1 + status=10

**禁忌**：
- ❌ 不要先点「通过」再去退款 — 万一财务忘了去商户后台，系统已记账"已退款"但客户实际未收到钱
- ❌ 不要走「整单退费」入口 — refundType=3 守卫 `Order.status=10`，进不去；且整单退副作用与本场景不同（整单退不动 Coupon/Deposit）
- ❌ 不要走「取消订单」入口 — `status=5` 时取消按钮被守卫拦死

**销售/客户沟通话术**：
> "您的订单因为优惠政策审核未通过被拒绝，但您的付款已经成功扣款。系统已经自动生成退款工单，我们财务正在处理原路退款，钱会按 [微信/支付宝] 的退款规则在 1-3 个工作日内回到您的支付账户，请耐心等待。退款完成后订单会自动作废，您可以重新下单（不带该优惠政策）。"

**审计 SQL**：
```sql
-- 查所有 refundType=5 工单
SELECT r.no AS 退款单号, o.no AS 原订单号, s.name AS 学生,
       r."refundPrice" / 100.0 AS 退款元,
       r.plan->>'payMethod' AS 支付方式,
       r.plan->>'channelOrderNo' AS 渠道单号,
       r.plan->>'approverComment' AS 审批拒绝理由,
       CASE r."approvalStatus"
         WHEN 0 THEN '待审批'
         WHEN 1 THEN '已通过(已退款)'
         WHEN 2 THEN '已拒绝(异常保留)'
       END AS 状态,
       u.nickname AS 审批人(财务), r."approvedAt" AS 财务审批时间
FROM refunds r
LEFT JOIN payments p ON p.id = r."paymentId"
LEFT JOIN orders o ON o.id = p."orderId"
LEFT JOIN students s ON s.id = r."studentId"
LEFT JOIN users u ON u.id = r."approverId"
WHERE r."refundType" = 5
ORDER BY r."createdAt" DESC;
```

### 🔥 Q12（v3.4 wechat/alipay；v3.6 扩展 offline；v3.6.1 UX 自动切面板）：订单显示「对账异常」（红 banner）怎么处理？

**业务情景**：财务核对发现公司银行账户与渠道方/凭证金额对不上（少收/多收/没收到钱），点了「标记对账异常」。订单卡在 `status=5 + Payment.reviewStatus=3 + approvalStatus≠3`。**v3.4 之前是死锁，v3.4 起 wechat/alipay 有三出口，v3.6 起 offline 也走三出口；v3.6.1 起点完标记异常弹窗自动切三出口面板**。

**正确处理路径**（v3.4 + v3.6 + v3.6.1）：
1. 销售/客户看到红 banner「对账异常」+ 三出口说明
2. 财务（或 super_admin）到「财务管理 / 对账」找到该 Payment 行 → 点开弹窗
   - 如果**刚点完「标记对账异常」**：弹窗会自动切到三按钮处理面板（v3.6.1），可直接进入第 3 步
   - 如果**之前关掉了弹窗**：在列表里 reviewStatus=3 的行点详情/审核重新打开，同样显示三按钮处理面板
3. 弹窗显示**三按钮处理面板**（必填说明）：
   - **E1「重新对账通过」**：财务**先到渠道方商户后台（wechat/alipay）或银行流水（offline）**确认钱已到公司账户（先前看错了）→ 点该按钮 → Order 5→10；offline 同步把 Payment.status 5→10 + 写 successTime（v3.6）
   - **E2「金额不符退款」**：到账金额与订单价不一致（如手续费扣除导致少收 0.01 元）→ 输入**实际到账金额（元）**→ 点该按钮 → 系统建 refundType=6 工单（金额 = 实到全额）→ 同事或本人到「退款审批」点通过 → **先到渠道方商户后台或线下原路退还实到金额给客户** → 回系统点通过 → Order 5→30 + 课时回收 + 副作用回滚。**销售如需重启交易：让客户重新下单**（不要在这条订单上做任何"修补"）
   - **E3「确认丢账并关闭」**：到渠道方商户后台或银行流水确认渠道方退回/拒结算，公司**根本没收到钱** → 点该按钮 → Order 5→30 + Payment.status → 30（wechat/alipay 10→30 / offline 5→30）+ 课时回收 + 副作用回滚（不建 Refund，无款可退）

**禁忌**：
- ❌ 不要默认走 E3 — 它不可撤销，必须先到商户后台/银行流水核实公司确未收到款
- ❌ 不要走「取消订单」入口 — `status=5 + reviewStatus=3` 三种支付方式都被守卫拦死
- ❌ 不要把「金额不符」当成「重新对账通过」放过去 — 钱不对就有合规风险
- ❌ E2 路径**不要先点退款审批通过再去渠道方/线下退款** — 客户没收到钱但系统已记"已退款"
- ❌ 不要尝试人工 SQL 改 Payment.reviewStatus=2 — v3.4 前的旧做法已废弃
- ❌ offline 单**不要混用「拒绝凭证（快捷 5→0）」和「标记异常（走三出口）」**：凭证一眼是错时走快捷；凭证看起来真但金额/到账存疑时走标记异常（v3.6）

**业务结局对照**：

| 实情 | 选 | 系统动作 | 钱去哪 |
|---|---|---|---|
| 财务先前看错流水 | E1 | Order 5→10 | 留公司账户 |
| 少收手续费几分钱 | E2 | Order 5→30 + 全额退（含已收的几分）| 原路退给客户 |
| 客户漏付几十块 | E2 | Order 5→30 + 全额退（公司收到多少退多少）| 原路退给客户 |
| 客户多付了 | E2 | Order 5→30 + 全额退（含多付那部分）| 原路退给客户 |
| 渠道方退回/没结算 | E3 | Order 5→30 + 课时回收 | 钱本就不在公司 |

**销售/客户沟通话术（E2 场景）**：
> "您支付的金额我们核对到账后发现与订单价格不一致。为避免后续对账纠纷，我们会先把您已支付的 ¥X 通过 [微信/支付宝] 原路退回到您的支付账户（1-3 个工作日），如果您仍希望报名，烦请退款到账后重新下单。给您带来不便非常抱歉。"

**审计 SQL**：
```sql
-- 查所有 refundType=6 金额不符退款工单
SELECT r.no AS 退款单号, o.no AS 原订单号, s.name AS 学生,
       (r.plan->>'orderPrice')::int / 100.0 AS 应付元,
       (r.plan->>'actualAmount')::int / 100.0 AS 实到元,
       (r.plan->>'delta')::int / 100.0 AS 差额元,
       r.plan->>'payMethod' AS 支付方式,
       r.plan->>'channelOrderNo' AS 渠道单号,
       r.plan->>'reviewComment' AS 财务说明,
       CASE r."approvalStatus"
         WHEN 0 THEN '待审批'
         WHEN 1 THEN '已通过(已退款)'
         WHEN 2 THEN '已拒绝'
       END AS 状态
FROM refunds r
LEFT JOIN payments p ON p.id = r."paymentId"
LEFT JOIN orders o ON o.id = p."orderId"
LEFT JOIN students s ON s.id = r."studentId"
WHERE r."refundType" = 6
ORDER BY r."createdAt" DESC;

-- 查所有 reconcile_lost 关闭单（E3 路径）
SELECT o.no, o.status, o."cancelReasonCode", osl.reason, osl."createdAt"
FROM orders o
JOIN order_status_logs osl ON osl."orderId" = o.id
WHERE osl."reasonCode" = 'reconcile_lost'
ORDER BY osl."createdAt" DESC;
```

### 🔥 Q6：取消量突然异常增高，怎么排查？
**查询 SQL**：
```sql
-- 最近 7 天每日取消量
SELECT
  DATE(cancelledAt) AS 日期,
  COUNT(*) AS 取消数,
  COUNT(DISTINCT cancelledById) AS 操作人数,
  campusId,
  cancelReasonCode,
  COUNT(*) AS 该原因码次数
FROM orders
WHERE cancelledAt > NOW() - INTERVAL '7 days'
GROUP BY DATE(cancelledAt), campusId, cancelReasonCode
ORDER BY 日期 DESC, 取消数 DESC;
```
- 如果某操作人取消量异常 → 可能误操作
- 如果某原因码异常增多 → 业务侧问题（如新课程定价不合理）
- 告警停留日志级（docker logs / console.warn）；项目已决定不接入 Sentry

---

## 六、SQL 速查（DBA / 财务对账用）

### 订单 / 取消相关

```sql
-- 1. 某段时间所有取消订单（含金额）
SELECT
  o.no, s.name, c.name AS 校区, o.payPrice,
  osl.reasonCode, osl.reason,
  u.nickname AS 操作人,
  osl.createdAt AS 取消时间,
  (osl.metadata->>'releasedDepositAmount')::int / 100.0 AS 释放定金元
FROM orders o
JOIN order_status_logs osl ON osl.orderId = o.id AND osl.toStatus = 30
JOIN students s ON o.studentId = s.id
JOIN campuses c ON o.campusId = c.id
LEFT JOIN users u ON osl.operatorId = u.id
WHERE osl.createdAt BETWEEN '2026-05-01' AND '2026-06-01';

-- 2. 取消单金额聚合（按校区 / 按原因码）
SELECT
  c.name AS 校区,
  osl.reasonCode AS 原因码,
  COUNT(*) AS 取消单数,
  SUM((osl.metadata->>'closedPaymentAmount')::int) / 100.0 AS 关闭支付单总额元,
  SUM((osl.metadata->>'releasedDepositAmount')::int) / 100.0 AS 释放定金总额元,
  SUM((osl.metadata->>'releasedCouponAmount')::int) / 100.0 AS 释放优惠券总额元
FROM order_status_logs osl
JOIN orders o ON osl.orderId = o.id
JOIN campuses c ON o.campusId = c.id
WHERE osl.toStatus = 30
  AND osl.createdAt BETWEEN '2026-05-01' AND '2026-06-01'
GROUP BY c.name, osl.reasonCode
ORDER BY c.name, 取消单数 DESC;

-- 3. 找出"运营作废"操作（异常监控）
SELECT
  o.no, s.name, u.nickname AS 操作人, osl.reason, osl.createdAt
FROM order_status_logs osl
JOIN orders o ON osl.orderId = o.id
JOIN students s ON o.studentId = s.id
LEFT JOIN users u ON osl.operatorId = u.id
WHERE osl.reasonCode = 'operational_void'
  AND osl.createdAt > NOW() - INTERVAL '30 days'
ORDER BY osl.createdAt DESC;

-- 4. 查 payment.status 分布（财务对账核心）
SELECT status,
  CASE status
    WHEN 0 THEN '待支付'
    WHEN 10 THEN '已支付'
    WHEN 20 THEN '已退款'
    WHEN 30 THEN '已关闭'
    ELSE '未知' END AS 状态,
  COUNT(*) AS 数量,
  SUM(price) / 100.0 AS 总金额元
FROM payments
GROUP BY status
ORDER BY status;

-- 5. 数据完整性检查：是否有"待审批中"的取消单（正常应为 0）
SELECT COUNT(*) FROM orders
WHERE status = 30 AND "approvalStatus" = 1;

-- 6. v3.0 在途资金看板（按校区 + 支付方式）
SELECT
  c.name AS 校区,
  COALESCE(p."payMethod", 'unknown') AS 支付方式,
  COUNT(*) AS 订单数,
  SUM(o."payPrice") / 100.0 AS 在途金额元,
  MIN(o."payTime") AS 最早进入待对账时间,
  EXTRACT(EPOCH FROM (NOW() - MIN(o."payTime"))) / 3600 AS 最长待对账小时
FROM orders o
LEFT JOIN payments p ON p."orderId" = o.id
JOIN campuses c ON c.id = o."campusId"
WHERE o.status = 5 AND o."deletedAt" IS NULL
GROUP BY c.name, p."payMethod"
ORDER BY c.name, 在途金额元 DESC;

-- 7. v3.0 找出"晚到回调"事件（异常监控，应当极罕见）
SELECT o.no AS 订单号, osl."metadata"->>'payMethod' AS 渠道,
       osl."metadata"->>'channelOrderNo' AS 流水号,
       osl."createdAt" AS 回调到达时间
FROM order_status_logs osl
JOIN orders o ON o.id = osl."orderId"
WHERE osl."reasonCode" = 'delayed_callback_after_cancel'
ORDER BY osl."createdAt" DESC LIMIT 50;

-- 8. v3.0/v3.4 对账异常全生命周期（标记 + 三出口审计）
SELECT o.no AS 订单号, osl."reasonCode" AS 事件,
       osl."metadata"->>'payMethod' AS 渠道,
       osl."metadata"->>'channelOrderNo' AS 流水号,
       osl."metadata"->>'reviewComment' AS 财务说明,
       u.nickname AS 财务,
       osl."createdAt"
FROM order_status_logs osl
JOIN orders o ON o.id = osl."orderId"
LEFT JOIN users u ON u.id = osl."operatorId"
WHERE osl."reasonCode" IN (
  'reconcile_anomaly',                  -- v3.0 标记异常（fromStatus=5 toStatus=5）
  'reconcile_reapprove',                -- v3.4 E1 重新对账通过（toStatus=10）
  'reconcile_mismatch_refund_pending',  -- v3.4 E2 建退款工单（toStatus=5 暂保留）
  'reconcile_mismatch_refunded',        -- v3.4 E2 审批通过（toStatus=30）
  'reconcile_lost'                      -- v3.4 E3 确认丢账（toStatus=30）
)
ORDER BY o.no, osl."createdAt" DESC LIMIT 100;

-- 9. v3.0 找出"凭证作废"事件（offline 财务拒绝凭证后退到 status=0）
SELECT o.no AS 订单号, osl."metadata"->>'reviewComment' AS 拒绝原因,
       u.nickname AS 财务, osl."createdAt"
FROM order_status_logs osl
JOIN orders o ON o.id = osl."orderId"
LEFT JOIN users u ON u.id = osl."operatorId"
WHERE osl."reasonCode" = 'voucher_voided'
ORDER BY osl."createdAt" DESC LIMIT 50;

-- 10. v3.0 status=5 长时间未对账告警（>72h 视为 SLA 超时）
SELECT o.no, c.name AS 校区, p."payMethod", o."payTime",
       EXTRACT(EPOCH FROM (NOW() - o."payTime")) / 3600 AS 待对账小时
FROM orders o
LEFT JOIN payments p ON p."orderId" = o.id
JOIN campuses c ON c.id = o."campusId"
WHERE o.status = 5 AND o."deletedAt" IS NULL
  AND o."payTime" < NOW() - INTERVAL '72 hours'
ORDER BY o."payTime";

-- 11. v3.1 「审批被拒+客户已扣款」死锁监控（未补建工单的）
--     正常情况应当 0 行；如果有应该立即跑 scripts/repair-approval-rejected-deadlocks.mjs APPLY=1
SELECT o.no, c.name AS 校区, p."payMethod",
       p.price / 100.0 AS 待退元, o."payTime",
       oa."approverComment" AS 审批拒绝理由,
       EXTRACT(EPOCH FROM (NOW() - o."payTime")) / 3600 AS 死锁小时
FROM orders o
LEFT JOIN payments p ON p."orderId" = o.id
LEFT JOIN order_approvals oa ON oa."orderId" = o.id
JOIN campuses c ON c.id = o."campusId"
LEFT JOIN refunds r ON r."paymentId" = p.id
  AND r."refundType" = 5
  AND r."approvalStatus" IN (0, 1)
WHERE o.status = 5
  AND o."approvalStatus" = 3
  AND p.status = 10
  AND r.id IS NULL  -- 没工单的
  AND o."deletedAt" IS NULL
ORDER BY o."payTime";

-- 12. v3.1 refundType=5 审批拒退工单全景
SELECT r.no AS 退款单号, o.no AS 原订单, s.name AS 学生, c.name AS 校区,
       r."refundPrice" / 100.0 AS 退款元,
       r.plan->>'payMethod' AS 支付方式,
       r.plan->>'channelOrderNo' AS 渠道单号,
       CASE r."approvalStatus"
         WHEN 0 THEN '待审批'
         WHEN 1 THEN '已通过(已退款)'
         WHEN 2 THEN '已拒绝(保留)'
       END AS 状态,
       u.nickname AS 财务, r."approvedAt"
FROM refunds r
LEFT JOIN payments p ON p.id = r."paymentId"
LEFT JOIN orders o ON o.id = p."orderId"
LEFT JOIN students s ON s.id = r."studentId"
LEFT JOIN campuses c ON c.id = r."campusId"
LEFT JOIN users u ON u.id = r."approverId"
WHERE r."refundType" = 5
ORDER BY r."createdAt" DESC;
```

### 业务数据回滚（应急用）

如果发现新代码 bug 误取消了订单，凭 OrderStatusLog.metadata 反向恢复：

```sql
-- 步骤 1：找出误取消窗口的订单
WITH wrong_cancels AS (
  SELECT orderId, fromStatus, metadata
  FROM order_status_logs
  WHERE createdAt BETWEEN '2026-XX-XX HH:MM' AND '...'
    AND toStatus = 30
)
SELECT * FROM wrong_cancels LIMIT 100;  -- 先确认范围

-- 步骤 2：恢复订单状态（务必在事务里执行）
BEGIN;
UPDATE orders SET
  status = osl.fromStatus,
  cancelledAt = NULL, cancelReasonCode = NULL,
  cancelReason = NULL, cancelledById = NULL
FROM order_status_logs osl
WHERE orders.id = osl.orderId
  AND osl.toStatus = 30
  AND osl.createdAt BETWEEN '...' AND '...';

-- 步骤 3：反向锁回优惠券
UPDATE coupons SET
  status = 2, orderId = osl.orderId, dealTime = osl.createdAt
FROM order_status_logs osl
WHERE coupons.id = ANY(
    ARRAY(SELECT jsonb_array_elements_text(osl.metadata->'releasedCouponIds'))
  )
  AND osl.toStatus = 30
  AND osl.createdAt BETWEEN '...' AND '...';

-- 步骤 4：反向锁回定金（同模式）
UPDATE deposits SET
  status = 2, appliedOrderId = osl.orderId, appliedAt = osl.createdAt
FROM order_status_logs osl
WHERE deposits.id = ANY(
    ARRAY(SELECT jsonb_array_elements_text(osl.metadata->'releasedDepositIds'))
  )
  AND osl.toStatus = 30
  AND osl.createdAt BETWEEN '...' AND '...';

-- 步骤 5：反向恢复支付单（status=30 → 0）
UPDATE payments SET status = 0
WHERE id = ANY(
    ARRAY(SELECT jsonb_array_elements_text(osl.metadata->'closedPaymentIds'))
    FROM order_status_logs osl
    WHERE osl.toStatus = 30
      AND osl.createdAt BETWEEN '...' AND '...'
  );

-- 确认无误后
COMMIT;
-- 出问题
ROLLBACK;
```

⚠️ **执行回滚 SQL 前必须**：
1. 先 SELECT 验证范围
2. 在事务里执行
3. dump 一份取消的快照（防止再次出错）
4. 通知所有受影响用户

---

## 七、Phase 2 已上线能力速览（2026-05-06 起）

> **状态**：印象城旗舰校区灰度运行中；其他校区维持 Phase 1 老路径。完整 SOP 见 [§ 八](#八phase-2-灰度运维-sop)。

### 7.1 二维码过期 + 切换支付方式（B/C 场景）✅
- 二维码过期（`expireTime < now`）系统自动 status=30（cron 每 10 分钟）
- 订单创建超 `ORDER_PAYMENT_TIMEOUT_HOURS`（默认 24h）未支付 → 系统自动取消（reasonCode=payment_timeout，operatorId=null）
- 用户切换支付方式时旧 Payment 自动 status=30 + 清 unique 字段（保留审计），新 Payment 创建

### 7.2 撤销窗口 15 分钟 ✅（仅灰度白名单内校区）
- 取消后 toast 显示"撤销"按钮（duration=15s）
- 详情页 CancelLogCard 显示"⏱ 还可在 X 分钟内撤销取消"+ 倒计时
- 副作用模式：**软冻结**（status 不变，仅打 `pendingReleaseAt` 标记）→ 15min 后 cron 真释放
- 撤销期间优惠券/定金对其他订单**不可见、不可用**（status 仍是已使用）
- 灰度外校区维持 Phase 1 **硬释放**模式（取消即真释放，不可撤销）

### 7.3 Outbox 异步事件 ✅
- 取消订单后异步触发：
  - **微信通知**学生家长（公众号"模板消息"，订单卡片 5 字段：学员姓名/报名课程/金额/取消原因/订单编号）
  - **Lead 状态自动重算**（无已支付订单 → achievementStatus 置 null，销售看到学生回到"跟进中"）
- 失败自动重试（指数退避 1+2+4+8+16=31min，5 次后 status=dead_letter）

### 7.4 灰度 + 监控 ✅
- Feature flag 控制（env：`FF_ORDER_CANCEL_PHASE2` + `FF_ORDER_CANCEL_PHASE2_CAMPUSES`）
- 取消量异常监控（cron 每日凌晨 1 点写 metrics_daily，3σ 异常告警）

### 7.5 长期路线图（Phase 2.5+）
- **取消 + 退款统一入口**（Stripe / Shopify 范式）：用户视角永远只点"取消"按钮，后端按 status 自动分流
- **依赖**：必须先接入微信支付 V3 / 支付宝退款 SDK（详见 todo.md "TODO：线上退款接入"）

---

## 八、Phase 2 灰度运维 SOP

> **当前灰度状态**：仅 `cmokpw18t00jnqo01rvxr0mck`（印象城旗舰校区）启用 Phase 2，其他校区维持 Phase 1。
> **运维节奏**：印象城跑稳 3 天 → 全量上线；任何指标红灯立即回滚到上一档。

### 8.1 每日健康检查（必做，1 分钟）

**命令**：
```bash
bash scripts/phase2-daily-health-check.sh
```

**5 个指标判读**：

| # | 指标 | 期望值 | 红灯应对 |
|---|---|---|---|
| 1 | Outbox 死信队列（dead_letter）| **0** | 看 `lastError` 字段排查对应 handler |
| 2 | 微信通知失败（24h 内 status=2）| **≤2 偶发可接受** | 多于此说明 templateId 失效 / access_token 异常 / 字段名漂移 |
| 3 | 印象城最近 7 天取消量 | **单日 ≤5（按现规模）** | 飙到 20+ → 销售误用或业务异常 |
| 4 | 撤销窗口异常滞留（>30min 未释放）| **4 张表全部 = 0** | 非 0 → cron 漏跑，重启 app-claude |
| 5 | Outbox 状态分布（pending）| **<50** | pending 堆积 → outbox-worker 卡死，重启容器 |

**单条排查 SQL**：

```sql
-- 看一条具体死信的错误
SELECT topic, payload, "retryCount", "lastError", "createdAt"
FROM outbox_events WHERE status = 'dead_letter' ORDER BY "createdAt" DESC LIMIT 5;

-- 看一条具体微信失败的错误码
SELECT type, content, "errorMsg", "createdAt"
FROM wechat_notifications WHERE status = 2 ORDER BY "createdAt" DESC LIMIT 5;
```

### 8.2 全量上线 SOP（灰度跑稳 3 天后）

**前置条件**：
- [ ] 连续 3 天健康检查 5 项全绿
- [ ] 至少 1 个真实学生取消订单后家长**真收到**通知卡片（手动确认）
- [ ] 业务方（校区运营 / 财务）确认"取消记录"功能符合预期

**执行命令**（远程改 env + 重启容器，不需要重 build 镜像）：

```bash
# Step 1: 清空灰度白名单（设为空 = 全开）
ssh deploy@ems.ben-le.cn 'sed -i "s/^FF_ORDER_CANCEL_PHASE2_CAMPUSES=.*/FF_ORDER_CANCEL_PHASE2_CAMPUSES=/" /opt/ems/.env.production.local && grep "FF_ORDER_CANCEL_PHASE2" /opt/ems/.env.production.local'

# Step 2: 重启 app-claude
ssh deploy@ems.ben-le.cn 'cd /opt/ems && docker compose -f docker-compose.prod.yml up -d --force-recreate app-claude'
```

**生效后**：所有校区从此走 Phase 2（撤销窗口 / outbox / 二维码过期 / 24h 自动取消）。

**全量后第 1 天必做**：再跑一次 §8.1 健康检查，确认其他校区取消事件被正常处理。

### 8.3 三层回滚预案

#### 🟡 层 1：缩回灰度（推荐 — 用于"某校区/某个流程偶发异常"）

```bash
# 回到仅印象城灰度
ssh deploy@ems.ben-le.cn 'sed -i "s/^FF_ORDER_CANCEL_PHASE2_CAMPUSES=.*/FF_ORDER_CANCEL_PHASE2_CAMPUSES=cmokpw18t00jnqo01rvxr0mck/" /opt/ems/.env.production.local'
ssh deploy@ems.ben-le.cn 'cd /opt/ems && docker compose -f docker-compose.prod.yml up -d --force-recreate app-claude'
```

#### 🟠 层 2：完全关闭 Phase 2（用于"软冻结/撤销窗口"出严重 bug）

```bash
# 所有校区回到 Phase 1 硬释放老路径
ssh deploy@ems.ben-le.cn 'sed -i "s/^FF_ORDER_CANCEL_PHASE2=.*/FF_ORDER_CANCEL_PHASE2=false/" /opt/ems/.env.production.local && cd /opt/ems && docker compose -f docker-compose.prod.yml up -d --force-recreate app-claude'
```

⚠️ 注意：
- `release-pending` cron 不依赖 FF，**已经冻结的 pendingReleaseAt 记录仍会被释放**（safe）
- `expire-payments` 在 FF=false 时不再自动取消订单，但已经过期的 Payment 仍会被关闭（这是它的兜底逻辑）

#### 🔴 层 3：代码回滚（极端：发现某 commit 引入数据破坏）

```bash
git revert <bad-commit-hash>     # 反向生成新 commit，安全可逆
./redeploy.sh                     # 重新构建镜像 + 部署
```

回退后：
- 数据库 schema 字段保留（pendingReleaseAt / cancelledAt 等无害留空）
- 旧代码不读这些字段，零冲突
- OrderStatusLog 审计记录保留（旧代码不展示 UI 但表数据无损）

#### 业务数据回滚（误取消批量恢复，详见 §6 SQL 速查）

如果某次操作误取消了一批订单 → 用 OrderStatusLog.metadata 反向恢复：
```sql
-- 模板见 §6 "业务数据回滚"
WITH wrong_cancels AS (
  SELECT "orderId", "fromStatus", metadata FROM order_status_logs
  WHERE "createdAt" BETWEEN 'YYYY-MM-DD HH:MM' AND '...' AND "toStatus" = 30
) SELECT * FROM wrong_cancels;
-- 再 BEGIN; UPDATE; COMMIT/ROLLBACK
```

### 8.4 Cron worker 异常排查

4 个 cron 任务都跑在 app-claude 容器内，由 Next.js 15 instrumentation hook 启动。

**查 cron 是否还活着**：
```bash
ssh deploy@ems.ben-le.cn 'docker logs --tail 200 app-claude 2>&1 | grep "\[cron"'
```

期望看到：
- `[cron] 已注册: expire-payments（每 600s）`
- `[cron] 已注册: release-pending（每 60s）`
- `[cron] 已注册: outbox-worker（每 5s）`
- `[cron] 已注册: daily-metrics（每 3600s）`

**单 job 失败的日志**：
```bash
# expire-payments 报错
ssh deploy@ems.ben-le.cn 'docker logs --tail 500 app-claude 2>&1 | grep "cron:expire-payments"'

# outbox-worker 报错
ssh deploy@ems.ben-le.cn 'docker logs --tail 500 app-claude 2>&1 | grep "cron:outbox\|outbox]"'
```

**重启 cron**（不重启数据库 / 反代）：
```bash
ssh deploy@ems.ben-le.cn 'docker restart app-claude'
```

容器 restart 后 cron 会自动 catch up（启动时立即跑一次每个 job），不会丢任务。

### 8.5 微信通知模板配置维护

**当前模板信息**：
- AppID：`wx76d6d4eb617cae3a`（服务号「本乐宇宙」）
- 入口：mp.weixin.qq.com → 广告与服务 → 模板消息（**不是订阅通知**）
- 模板 ID：`fCG6G0Dvxw2WdYpORVpJdEnWbAiv2VdOGUEW5rMgDno`
- 字段映射：thing7=学员姓名 / thing6=报名课程 / amount2=金额 / const4=取消原因 / character_string9=订单编号
- 8 个原因码枚举值已审核通过（注意"其他原因"而非"其他"）

**模板字段名变更场景**（如重新申请新模板）：
1. 后台拿新模板 ID + 5 个新字段名
2. SSH 改 `/opt/ems/.env.production.local` 对应的 `WECHAT_ORDER_CANCEL_*` 变量
3. `docker compose up -d --force-recreate app-claude` 重启即可（不需要重新 build）

**模板枚举值变更场景**（如新增/重命名取消原因）：
1. 微信后台模板"管理枚举值"加新枚举（≤20 字）
2. 等审核通过
3. 同步改代码 `src/lib/order-cancel-reasons.ts` 的 `label` 字段
4. `./redeploy.sh` 完整部署（必须重新 build，因为代码改了）

⚠️ **重要**：微信侧 label 与代码侧 label **必须严格一致**，差一个字模板消息就会被微信拒收（errcode 47003 之类）。

---

## 九、Phase 3「已支付待对账」升级摘要（2026-05-07）

> **状态**：全量上线（不灰度）。Phase 3 是状态机本身的升级，按业务正确性必须全量生效。
> Phase 2 的灰度（软冻结/撤销窗口）继续保留，复用 `FF_ORDER_CANCEL_PHASE2_CAMPUSES` 控制。

### 9.1 新状态机 + 财务对账闭环

| 旧（Phase 1/2）| 新（Phase 3） |
|---|---|
| offline 走"两步制"，wechat/alipay 走"一步制" | **三种支付方式统一两步制** |
| Order.status: 0 → 10（直接） | Order.status: 0 → 5 → 10 |
| reviewStatus 仅 offline 用 | reviewStatus 三种方式都用（1=待对账, 2=通过, 3=异常）|
| 取消后晚到回调会"复活"订单 | 防御逻辑兜底，Payment→20 + 财务工单 |
| 取消时课时账户"漏挂"在学生名下 | 未消耗课时全删；已消耗禁止取消 |
| 财务无法看微信/支付宝在途 | 财务页"在途资金"看板按支付方式分组 |

### 9.2 三种支付方式统一对账 SOP

**财务每个工作日早上**（约 10:00 钱通常已 T+1 结算到账）：

1. 进财务管理 → 支付管理 Tab
2. 顶部"在途资金"看板看总量
3. 筛选 `审核状态=待审核`，逐个处理：
   - **offline 行**：点"审核" → 看凭证图 → 核对金额 → 通过 / 拒绝
     - 通过 → Payment.status: **5→10**（v3.3 起；旧版本是 0→10）+ reviewStatus: 1→2 + Order.status: 5→10
     - 拒绝 → Payment.status: **5→30**（v3.3 起；旧版本是 0→30）+ reviewStatus: 1→3 + Order.status: 5→0（凭证作废，销售可重新提交）
   - **wechat 行**：复制 channelOrderNo → 到微信支付商户后台搜索 → 核对到账
     - 通过 → Payment.reviewStatus: 1→2 + Order.status: 5→10
     - 标记异常 → Payment.reviewStatus: 1→3 + Order.status 维持 5（不回退）+ 工单
   - **alipay 行**：同 wechat（用支付宝商户后台核对 trade_no）

> 💡 微信/支付宝路径**不能"拒绝"**（API 会报错），渠道方已确认收款不能反悔，必须用"标记异常"+ 人工跟进。

### 9.3 在途资金看板

财务管理 → 支付管理 Tab 顶部黄色卡片：

```
🟡 在途资金（已支付待对账）           合计 N 单 / ¥X.XX

┌──────────────┬──────────────┬──────────────┐
│ 第三方         │ 微信         │ 支付宝       │
│ ¥56,200.00   │ 无            │ 无           │
│ 4 单 · 最早    │              │              │
│ 2026-05-04   │              │              │
└──────────────┴──────────────┴──────────────┘
```

- 数据源：`/api/finance/in-flight?campusId=...`
- 当前校区有 status=5 订单时显示，无则隐藏整个卡片
- "最早" 字段提示该方式最久没对账的订单时间，超 72h 应跟进

### 9.4 异常事件处理（延迟回调 / 对账异常）

#### 事件 1：`payment.callback_after_cancel` —— 取消后晚到的支付回调

**触发条件**：
- 销售取消订单 → 客户在数秒内扫码完成（极罕见）→ 微信/支付宝回调晚到达
- 系统已写 `OrderStatusLog reasonCode="delayed_callback_after_cancel"` + Outbox 事件

**财务必须做**：
1. 收到 console.warn 日志（告警停留日志级，docker logs 可查）
2. 查 §6 SQL #7 拿到该 Payment 的 channelOrderNo
3. 到对应渠道方商户后台**主动发起退款**（钱已被收走）
4. 退款完成后系统记录 Refund 单 status=10

#### 事件 2：`payment.reconcile_anomaly` —— 财务标记的对账异常（v3.4 wechat/alipay 闭环 / v3.6 扩展 offline）

**触发条件**：
- 微信/支付宝回调说收款 / offline 凭证看似真实，但财务对账时发现公司银行账户没收到 / 金额对不上 / 客户漏付
- 财务在对账页点"标记对账异常"（v3.6 起 offline 也支持）
- Payment.reviewStatus = 3，Order.status 维持 5（Payment.status：offline 维持 5 / wechat/alipay 维持 10）

**财务必须做**（v3.4 + v3.6 UI 已支持，无需 SQL）：
1. 到对应渠道方商户后台（wechat/alipay）或银行流水（offline）核实实际到账情况
2. 回系统到「财务管理 / 对账」**重新打开**该支付单 → 弹窗显示三按钮处理面板
3. 按真实情况选 E1/E2/E3 之一（详见 §2.4 场景 E）：
   - **E1「重新对账通过」**：钱已到（财务先前误判）→ Payment.reviewStatus 3→2 + Payment.status（offline 5→10 / wechat/alipay 维持 10）+ Order 5→10
   - **E2「金额不符退款」**：钱到了但金额不符 → 输入实付金额建 refundType=6 工单 → 自己或同事到「财务管理 / 退款审批」点通过 → 全额退给客户（offline Payment 5→20 / wechat/alipay 10→20）
   - **E3「确认丢账并关闭」**：渠道方确认未到账 → Payment.status → 30（offline 5→30 / wechat/alipay 10→30）+ Order 5→30 + 课时回收 + 副作用回滚

**v3.4 之前的旧 SOP**（人工 SQL 改 Payment.reviewStatus + Order.status）已废弃，必走 UI 三出口确保审计日志完整。

新增 outbox topics：
- `payment.reconcile_mismatch_refund_created`（E2 建工单时）
- `payment.reconcile_lost`（E3 关闭时）

#### 事件 3：`approval.rejected_after_paid` —— 审批被拒 + 客户已扣款（v3.1）

**触发条件**：
- 销售提交带优惠政策的订单 → 客户在审批人决策前完成扫码付款 → 审批人拒绝订单
- `rejectOrder` 已扣款分支自动写 outbox + 建 `Refund(refundType=5)` 工单

**系统已自动做**：
- Payment.reviewStatus: 1→3（对账异常）
- 生成 `Refund(refundType=5, approvalStatus=0, refundPrice=payment.price)`，plan.mode="approval_rejected"
- OrderStatusLog reasonCode="approval_rejected_after_paid"
- Outbox topic="approval.rejected_after_paid"（handler `alertApprovalRejectedAfterPaid` 打 docker logs warn；告警停留日志级，不接入 Sentry）

**财务必须做**（详见 Q11）：
1. 收到 console.warn 日志（或订单详情页死锁红 banner）
2. 到 `/finance?tab=refunds` 找到该 refundType=5 工单
3. 先到微信/支付宝商户后台原路退款给客户
4. 回系统点「通过」让 Order 5→30 + Payment 10→20 + 课时回收

**与「对账异常」的区别（v3.4 更新）**：
- 对账异常（事件 2）：渠道方说收款但公司账户对不上 → 财务核实后走三出口 E1（误判）/ E2（金额不符全额退给客户 refundType=6）/ E3（丢账关单不退款）
- 审批拒退（事件 3）：渠道方已确认收款 + 公司账户已收 + 但优惠政策审批不过 → 全额退给客户（refundType=5 工单）

**refundType=5 vs refundType=6 区分**（业务来源不同，审计上独立追踪）：
- refundType=5：触发自审批拒绝（管理层介入）— `rejectOrder` 自动建
- refundType=6：触发自财务对账金额不符（财务介入）— 财务在对账弹窗主动建
- 副作用动作高度对齐：Payment 10→20 + Order 5→30 + 副作用回滚（课时回收 + Coupon/PromotionCode/Deposit 硬释放）

### 9.5 v3.0 数据迁移结果

| 环境 | status=5 历史单数 | 备注 |
|---|---|---|
| dev | 50 单 | 印象城 33 + 斗门 17 |
| prod | 4 单 | 全部斗门校区，¥56,200 |

迁移条件：`Order.status=0 AND Payment.payMethod="offline" AND Payment.status=0 AND Payment.reviewStatus=1` → status 0→5。

幂等可重跑（再跑一次 0 行受影响）。

---

## 十、退费操作完整指南（Phase 4，2026-05-07；v3.1 含审批拒退；v3.2 含 status=40 终态 + 按期退两步审批；v3.7 Phase 7 含已消耗课时拆期补满）

> **状态**：全量上线（不灰度）。退费规则收紧到唯一入口 `Order.status=10`，全期退完后进入终态 `status=40`。
> **v3.7（2026-05-17）**：解除「已消耗课时不能按期退/转期」P0 — 引入拆期补满（partial）模式，按未消耗比例折算 + 自动退原班，详见 10.9。

### 10.1 退费触发条件矩阵

| 场景 | 单期退费(2) | 整单退费(3) | 审批拒退(5, v3.1) |
|---|---|---|---|
| `Order.status = 0` | ❌ 客户从未扣款，没钱可退（走"取消订单"）| ❌ 同左 | ❌ 不适用 |
| `Order.status = 5` + `approvalStatus ≠ 3` | ❌ 凭证待对账（v3.0 新加守卫）| ❌ 同左 | ❌ 不适用 |
| **`Order.status = 5` + `approvalStatus = 3`**（v3.1 死锁）| ❌ 走 refundType=5 | ❌ 走 refundType=5 | ✅ **rejectOrder 自动建工单** — 财务在退款审批通过 |
| `Order.status = 10` + rolling SKU + 未消耗 | ✅ 单期按钮「退费」可点（仅 1 期） | ❌ 不显示（rolling 永远只有 1 期）| ❌ 不适用（不会从 status=10 触发）|
| **`Order.status = 10` + rolling SKU + 已消耗（v3.7）** | ✅ **单期按钮「退未消耗」可点 — 按比例折算（partial 模式）** | ❌ 同上 | ❌ 同上 |
| `Order.status = 10` + seasonal 单期 | ✅ 单期按钮可点 | ❌ 不显示（仅 1 期，没必要）| ❌ 同上 |
| `Order.status = 10` + seasonal 多期 + 未消耗 | ✅ 每期可独立退 | ✅ 顶部"整单退费"按钮可点 | ❌ 同上 |
| **`Order.status = 10` + seasonal 多期 + 已消耗（v3.7）** | ✅ **该期按钮「退未消耗」可点（partial 拆期）** | ✅ 整单退已支持按比例折算（v3.0） | ❌ 同上 |
| `Order.status = 10` + 已发起整单退（待审批/已通过）| ❌ 期级按钮全部隐藏 | ❌ 顶部按钮隐藏，显示"整单退费审批中"Badge | ❌ 同上 |
| `Order.status = 10` + 该期已退（`refundedAt` 已设）| ❌ 期级按钮变「已退费」+ disabled（v3.2）| — | ❌ 同上 |
| **`Order.status = 40`（已退费终态，v3.2）** | ❌ 所有退费入口拒绝「订单已退费完成」| ❌ 同左 | ❌ 同左 |
| `Order.status = 30` | ❌ 已取消订单不存在退费（取消时已经处理过 Coupon/Deposit/Payment）| ❌ 同左 | ❌ 同左 |

**期级按钮约束更新（v3.7）**：
- ❌ **`refundedAt` 已设**（按钮变「已退费」disabled）
- ❌ **`Order.status ≠ 10`**（按钮 disabled，提示订单凭证待对账或已退费）
- ✅ **`consumedHours === 0`**（按钮文案「退费」，走 full 模式整期退）
- ✅ **`consumedHours > 0`**（按钮文案「退未消耗」，走 partial 拆期模式 — v3.7 解锁）

「选班/改班」「转期」按钮独立约束：
- 选班/改班：`Order.status >= 5` + `refundedAt = null` 才可点（v3.0）
- 转期：`refundedAt = null` + 非 rolling 课程 才可点；`consumedHours > 0` 时按钮文案变「拆期转」（v3.7）

**refundType=5 守卫**：必须 `Order.status=5 && approvalStatus=3 && Payment.status=10 && 所有 ClassHour 未消耗`，否则财务点"通过"会报错。如果学生已经消耗过课时（消极概率事件，因为通常审批被拒到财务通过只需几个工作日），需先走按课时退款（refundType=1）冲销课时再处理 refundType=5。

### 10.2 单期退费 SOP（v3.2 两步审批 + 终态升级）

**适用场景**：seasonal 多期订单中，某期客户没参加（未消耗），想单独退该期。

**v3.2 改造背景**：早期 MVP 把「创建申请 + 立即审批」捏在一个按钮里调用 2 个 API（`orders:write` + `finance:write`），导致 sales/campus_admin/finance 三个角色都凑不齐两个权限，全部退不了款。v3.2 拆为两步法，与整单退/refundType=4/5 完全对齐。详见 lessons #129。

**操作步骤（两步法）**：
1. **销售/校管/前台 提交申请**
   - 进订单详情页 → "订单项目"卡片 → 找到目标期 → 点「退费」按钮
   - Dialog 显示该期的学费 + 教材金额预览 → 输入退费原因（可选）
   - 点「提交申请」按钮 → toast「已提交退费申请，请等待财务审批」
   - 后端：`POST /api/refunds/by-period`（permission: `orders:write`）→ 创建 `Refund(refundType=2, approvalStatus=0)`
2. **财务审批**
   - 进「财务管理 → 退款审批」tab
   - 看到带橙色「按期退」Badge 的工单 → 点「审批」
   - Dialog 显示按期退费明细（期号 / 课时 / 退学费 / 退教材 / 小计）+ 备注框
   - 点「通过」/「拒绝」
   - 后端：`PATCH /api/refunds/[id]?action=approve`（permission: `finance:write`）→ 分发到 `approvePeriodRefund` service
3. **审批通过后副作用**
   - `OrderItemPeriod.refundedAt = now() + refundAmount = 退款额`
   - `ClassHour.period/periodRemains/tuition/tuitionRemains` 都减相应值
   - 写 `ClassHourLedger(entryType=REFUND, delta=-hours, sourceType=refund)`
   - **全期退完检测（v3.2）**：聚合 `count refundedAt is null = 0` → `Order.status: 10 → 40` + 写 `OrderStatusLog(toStatus=40, reasonCode="period_refund_full")`；否则保持 status=10（部分退场景）

**UI 复合 Badge（v3.2）**：
| 订单状态 | 主 Badge | 副 Badge | 期级按钮 |
|---|---|---|---|
| status=10 + 全期未退 | 已对账 | — | 退费可点 |
| status=10 + 部分期已退 | 已对账 | 部分退费 X/Y（amber 黄）| 已退期按钮变「已退费」disabled |
| status=40 + 来自按期退 | 已退费（红）| 按期退（全）（红 outline）| 全部「已退费」disabled |
| status=40 + 来自整单退 | 已退费（红）| 整单退（红 outline）| 全部「已退费」disabled |

副 Badge 判别：前端读 `order.payment.refunds` 数组，存在 `refundType=3 && approvalStatus=1` → 整单退；否则 → 按期退（全）。

**禁忌**：
- ❌ 该期已消耗课时（`consumedHours > 0`）→ 按钮 disabled，必须走"整单退费"或"按课时退费"
- ❌ 该期已退（`refundedAt !== null`）→ 按钮文案变「已退费」+ disabled
- ❌ status=5 时按钮 disabled，提示"订单凭证待对账..."
- ❌ status=40 时按钮 disabled，提示「订单已退费完成」

### 10.3 整单退费 SOP

**适用场景**：seasonal **多期** 订单（≥ 2 期）+ status=10 + 客户要退整个剩余订单（含已部分消耗的期）。

**操作步骤**：
1. 销售/校管/前台/超管 在订单详情页 → "订单项目"卡片右上角 → 点"整单退费"按钮
2. 弹窗显示：
   - **每期明细**：期号 / 季节-学年 / 已消耗/总课时 / 退学费 / 退教材
   - **理论退款合计**（系统自动算）= Σ 各期未消耗学费 + 未确认收入教材
   - **实际金额输入框**（默认 = 理论值）
3. **输入实际金额**（与家长谈判后的最终值）：
   - `actual === theoretical`：备注选填
   - `actual < theoretical`（少退）：差额说明 ≥ 10 字必填，如"客户同意承担违约金 ¥500"
   - `actual > theoretical`（多退）：**仅超管/校管可提**，需输入 `OVER` 确认 + 差额说明
4. 提交 → 待财务审批
5. 财务在"财务管理 → 退款审批"tab 看到 mode=`整单退` Badge → 弹窗显示 perPeriod 明细 + theoretical/actual/diff → 通过/拒绝
6. 通过后：
   - 各期 OrderItemPeriod.refundedAt + refundAmount（按理论占比分摊 actualAmount）
   - 各期 OrderItemPeriod.textbookRevenueRecognized = true（防教材重退）
   - ClassHour.periodRemains/tuitionRemains 全部减为 0
   - 写 ClassHourLedger REFUND 条目
   - 写 OrderStatusLog `fromStatus=10, toStatus=40, reasonCode="order_full_refund"` + metadata 含 actualTotal/theoreticalTotal/difference/differenceReason
   - **Order.status: 10 → 40（已退费终态，v3.2）**：列表/详情显示主 Badge「已退费」+ 副 Badge「整单退」；退费/取消/删除/转期所有入口都拒绝

### 10.4 教材退还规则

按 `OrderItemPeriod.textbookRevenueRecognized` 字段精细判断（首次消耗该期课时时一次性确认教材收入）：

| 该期教材状态 | 退费规则 |
|---|---|
| `textbookRevenueRecognized = false`（未开课，教材未发） | **全退**（理论值 = `textbookPaid`）|
| `textbookRevenueRecognized = true`（已开过课，教材已发实物或视同已发）| **不退**（理论值 = 0）|

**业务理由**：教材作为实物商品，一旦学生开课就视同发出（不可逆），不能退还。

**例**：6 期订单，第 1 期已开课 5 节，第 2-6 期未开课：
- 第 1 期：教材已确认收入 → 教材 0；学费按比例退（剩余 25/30）
- 第 2-6 期：教材未确认 → 全退教材 + 全退学费

### 10.5 谈判型退款（实际值 vs 理论值）

**业务事实**：教培行业退款金额是销售/家长谈判结果，不是系统计算的理论值。

**系统支持**：
- 系统提供"理论值"作为谈判**起点**和**审计基准**
- 销售可输入"实际金额"作为谈判**终值**
- 差额 + 说明被完整保存到 `Refund.plan` JSON：`{ theoreticalTotal, actualTotal, difference, differenceReason }`
- 财务审批时能看到完整谈判过程

**安全护栏**：
| 差额方向 | 限制 |
|---|---|
| `actual === theoretical` | 备注选填 |
| `actual < theoretical`（少退）| 差额说明 ≥ 10 字必填 |
| `actual > theoretical`（多退，公司多付钱给客户）| 危险确认输 `OVER` + 仅 super_admin / campus_admin 可提，财务也需 super_admin / campus_admin 复核 |

**审计追溯**（财务月报对账用）：
```sql
-- 找出所有"多退"情况
SELECT o.no AS 订单号, s.name AS 学生,
       (r.plan->>'theoreticalTotal')::int / 100.0 AS 理论值元,
       r.refundPrice / 100.0 AS 实际值元,
       (r.plan->>'difference')::int / 100.0 AS 差额元,
       r.plan->>'differenceReason' AS 差额说明,
       u.nickname AS 操作人, u2.nickname AS 审批人
FROM refunds r
JOIN students s ON s.id = r."studentId"
LEFT JOIN order_status_logs osl ON osl."metadata"->>'refundId' = r.id AND osl."reasonCode"='order_full_refund'
LEFT JOIN orders o ON o.id = osl."orderId"
LEFT JOIN users u ON u.id = r."operatorId"
LEFT JOIN users u2 ON u2.id = r."approverId"
WHERE r."refundType" = 3
  AND (r.plan->>'difference')::int > 0  -- 多退
  AND r."approvalStatus" = 1
ORDER BY r."createdAt" DESC;
```

### 10.6 审批拒退 SOP（refundType=5，v3.1 新增）

**适用场景**：销售提交了带优惠政策的订单触发审批 → 客户在审批人决策前完成扫码付款（微信/支付宝）→ 审批人因优惠不合规拒绝订单。订单卡在 `status=5 + approvalStatus=3 + Payment.reviewStatus=3` 死锁态。

**这不是销售/审批人/财务任何一方能"避免"的场景**：审批与支付是两条并行链路，回调时机不可控。系统必须为这种合理但少见的复合状态提供闭环。

**完整链路图**：
```
销售建带优惠政策订单
  ↓
  createOrderApproval (approvalStatus=1 待审批)
  ↓
客户扫码付款
  ↓
  微信/支付宝回调 → handleWechatNotify / handleAlipayNotify
  ↓ status: 0→5, Payment.status=10 + reviewStatus=1, ClassHour 生成
  ↓
审批人在审批中心拒绝订单
  ↓
  rejectOrder 进入「已扣款分支」：
  ├─ Payment.reviewStatus: 1→3 + reviewComment="订单审批被拒：..."
  ├─ Refund.create(refundType=5, plan.mode="approval_rejected", refundPrice=payment.price)
  ├─ OrderStatusLog reasonCode="approval_rejected_after_paid"
  └─ Outbox topic="approval.rejected_after_paid" → alertApprovalRejectedAfterPaid handler
  ↓
订单详情页死锁态红 banner 显示「审批被拒+客户已扣款」+ 按钮「前往退款审批」
  ↓
财务点按钮 → /finance?tab=refunds
  ↓
财务在退款审批列表看到 refundType=5 工单（红色「审批拒退」徽章）
  ↓
弹窗显示：原订单号 / 支付方式 / 渠道单号 / 审批拒绝理由 / 退款金额
  ↓
财务先到对应渠道方商户后台：
  - 微信支付：mp.weixin.qq.com → 商户后台 → 交易管理 → 搜索 transaction_id → 原路退款
  - 支付宝：openhome.alipay.com → 商户后台 → 交易管理 → 搜索 trade_no → 原路退款
  ↓ 等 1-3 工作日，渠道方退款成功（客户收到钱）
  ↓
财务回系统点「通过」(approveApprovalRejectedRefund)：
  ├─ Payment.status: 10→20
  ├─ Order.status: 5→30, cancelReasonCode="approval_rejected_refunded", cancelledById=财务
  ├─ ClassHour 全删 + Ledger 全删
  ├─ Coupon/PromotionCode/Deposit 硬释放（与 cancelOrder Phase 1 一致）
  ├─ Refund.approvalStatus: 0→1, status: 0→10, successTime=now
  ├─ OrderStatusLog reasonCode="approval_rejected_refunded"
  └─ Outbox topic="order.cancelled"
```

**财务操作 SOP**：
1. 看到订单详情页死锁红 banner 或通过 docker logs 收到 `[ALERT][outbox] approval.rejected_after_paid` 告警
2. 点 banner 旁的「前往退款审批」按钮（或直接到 `/finance?tab=refunds`）
3. 切换到目标校区（左上角校区下拉）
4. 找到红色「审批拒退」徽章的工单 → 点「审批」
5. 弹窗看：
   - 原订单号（点击可跳到订单详情核对）
   - 支付方式 / 渠道单号（复制到商户后台搜索）
   - 退款金额 = payment.price（这是客户真实付款金额，可能 ≠ payPrice 因为优惠政策错误）
   - 审批拒绝理由（审批人填写的原因）
6. **先到商户后台原路退款**（重要 — 系统不调 SDK，只记账）
7. 等渠道方退款成功（一般 1-3 工作日）
8. 回系统点「通过」+ 填写备注（例如 "微信商户后台原路退款 ¥X，成功"）
9. 订单自动转「已取消」，整个闭环完成

**禁忌**：
- ❌ 先点「通过」再去退款 — 系统已标"已退款"但客户实际未收到钱（账实不符）
- ❌ 拒绝工单 — refundType=5 工单"拒绝"无意义（钱已经在渠道方，必须退）；唯一合法场景是发现 ClassHour 已消耗（系统会自动报错，不能通过），需先按课时退款冲销
- ❌ 想"取消订单"代替 refundType=5 — `status=5` 时取消按钮被守卫拦死
- ❌ 想用 SQL 改 Order.status 跳过工单 — 完全没有 audit trail，不可逆，财务对账月报对不上

**幂等性 & 故障恢复**：
- `rejectOrder` 已扣款分支检查 `Refund(paymentId, refundType=5, approvalStatus in [0,1])` 是否存在，存在则不重复建工单 — 防审批人多次操作或网络重试导致重复退款
- 历史 v3.1 上线前的死锁订单：跑 `scripts/repair-approval-rejected-deadlocks.mjs` DRY_RUN 盘点 → `APPLY=1` 补建工单（已在 prod 用于修复 `O20260512453875`）

### 10.7 退费 SQL 速查

```sql
-- 1. 整单退费完整列表（v3.0 新增 mode）
SELECT
  r.no, s.name AS 学生, c.name AS 校区,
  r."refundPeriods" AS 退课时, r."refundPrice" / 100.0 AS 实退元,
  (r.plan->>'theoreticalTotal')::int / 100.0 AS 理论元,
  CASE
    WHEN r."approvalStatus" = 0 THEN '待审批'
    WHEN r."approvalStatus" = 1 THEN '已通过'
    WHEN r."approvalStatus" = 2 THEN '已拒绝'
  END AS 状态,
  r."createdAt", u.nickname AS 申请人
FROM refunds r
LEFT JOIN students s ON s.id = r."studentId"
LEFT JOIN campuses c ON c.id = r."campusId"
LEFT JOIN users u ON u.id = r."operatorId"
WHERE r."refundType" = 3
ORDER BY r."createdAt" DESC;

-- 2. 教材退还统计（按是否已发出区分）
SELECT
  COUNT(*) FILTER (WHERE p."textbookRevenueRecognized" = true AND p."refundedAt" IS NOT NULL) AS 已确认教材_已退,
  COUNT(*) FILTER (WHERE p."textbookRevenueRecognized" = false AND p."refundedAt" IS NOT NULL) AS 未确认教材_已退,
  SUM(p."refundAmount") FILTER (WHERE p."refundedAt" IS NOT NULL) / 100.0 AS 退款总额元
FROM order_item_periods p;

-- 3. 谈判差额异常监控（多退 > ¥500 需关注）
SELECT
  r.no, s.name AS 学生, r."refundPrice"/100.0 AS 实退,
  (r.plan->>'theoreticalTotal')::int/100.0 AS 理论,
  (r.plan->>'difference')::int/100.0 AS 多退元,
  r.plan->>'differenceReason' AS 说明,
  u.nickname AS 申请人, u2.nickname AS 审批人
FROM refunds r
LEFT JOIN students s ON s.id = r."studentId"
LEFT JOIN users u ON u.id = r."operatorId"
LEFT JOIN users u2 ON u2.id = r."approverId"
WHERE r."refundType" = 3
  AND (r.plan->>'difference')::int > 50000  -- 多退超 ¥500
  AND r."approvalStatus" = 1  -- 已通过
ORDER BY (r.plan->>'difference')::int DESC;

-- 4. (v3.1) refundType=5 审批拒退工单 + 处理时长统计
SELECT r.no AS 退款单号, o.no AS 原订单, s.name AS 学生,
       r."refundPrice"/100.0 AS 退款元,
       r.plan->>'payMethod' AS 支付方式,
       r."createdAt" AS 建单时间,
       r."approvedAt" AS 审批时间,
       EXTRACT(EPOCH FROM (r."approvedAt" - r."createdAt"))/3600 AS 处理小时,
       CASE r."approvalStatus"
         WHEN 0 THEN '待审批'
         WHEN 1 THEN '已通过(已退款)'
         WHEN 2 THEN '已拒绝'
       END AS 状态
FROM refunds r
LEFT JOIN payments p ON p.id = r."paymentId"
LEFT JOIN orders o ON o.id = p."orderId"
LEFT JOIN students s ON s.id = r."studentId"
WHERE r."refundType" = 5
ORDER BY r."createdAt" DESC;

-- 5. (v3.1) 死锁监控：status=5 + approvalStatus=3 但没补建 refundType=5 工单的（应为 0）
SELECT o.no, s.name, p."payMethod", p.price/100.0 AS 待退元,
       NOW() - o."payTime" AS 死锁时长
FROM orders o
LEFT JOIN payments p ON p."orderId" = o.id
LEFT JOIN students s ON s.id = o."studentId"
LEFT JOIN refunds r ON r."paymentId" = p.id AND r."refundType" = 5 AND r."approvalStatus" IN (0,1)
WHERE o.status = 5 AND o."approvalStatus" = 3 AND p.status = 10
  AND r.id IS NULL
  AND o."deletedAt" IS NULL;

-- 6. (v3.2) status=40 已退费终态监控：所有期 refundedAt 应已设
SELECT o.no, s.name,
       COUNT(oip.id) AS 总期数,
       COUNT(oip."refundedAt") AS 已退期数,
       o."updatedAt"
FROM orders o
JOIN students s ON s.id = o."studentId"
LEFT JOIN order_items oi ON oi."orderId" = o.id
LEFT JOIN order_item_periods oip ON oip."orderItemId" = oi.id
WHERE o.status = 40 AND o."deletedAt" IS NULL
GROUP BY o.id, o.no, s.name, o."updatedAt"
HAVING COUNT(oip.id) != COUNT(oip."refundedAt")  -- 应为 0：所有期都应退完
ORDER BY o."updatedAt" DESC;

-- 7. (v3.2) 漏升级监控：status=10 但全期 refundedAt 已设（应跑 backfill admin API）
SELECT o.no, s.name, o.status,
       COUNT(oip.id) AS 总期数,
       COUNT(oip."refundedAt") AS 已退期数
FROM orders o
JOIN students s ON s.id = o."studentId"
LEFT JOIN order_items oi ON oi."orderId" = o.id
LEFT JOIN order_item_periods oip ON oip."orderItemId" = oi.id
WHERE o.status = 10 AND o."deletedAt" IS NULL
GROUP BY o.id, o.no, s.name, o.status
HAVING COUNT(oip.id) > 0 AND COUNT(oip.id) = COUNT(oip."refundedAt")
ORDER BY o."updatedAt" DESC;
```

### 10.8 status=40 终态数据修复（v3.2，一次性）

**触发场景**：v3.2 上线前已存在「status=10 但全期 refundedAt 已设」的订单（早期整单退/按期退完后没改 status），需要回填到 40。

**admin API**：`POST /api/admin/backfill-order-status-40`（permission: `settings:write`，仅 super_admin / campus_admin 可调）

**业务逻辑**：
1. 扫 `status=10 && deletedAt=null` 全表
2. 对每单聚合：所有 OrderItemPeriod.refundedAt 都已设 → 候选
3. 判断 reasonCode：存在 `Refund(refundType=3, approvalStatus=1)` → `order_full_refund`，否则 → `period_refund_full`
4. 事务内执行：`Order.status: 10→40` + 写 `OrderStatusLog(reasonCode=..., metadata.backfill=true)`
5. 返回 `{ scanned, updated, orders: [{ no, reasonCode }] }`

**幂等性**：再次调用只扫 status=10，已升级到 40 的不会重复处理。

**首次执行结果（prod，2026-05-12）**：扫描 10 单，更新 3 单：
- `O20260502570256` (order_full_refund) — 早期整单退漏改
- `O20260511933648` (period_refund_full) — 上一轮按期退两步审批改造时的存量
- `O20260511824660` (period_refund_full) — 同上

**调用方式**（管理员浏览器 console 内）：
```javascript
const r = await fetch("/api/admin/backfill-order-status-40", { method: "POST" });
console.log(await r.json());
```

或直接用 Playwright 脚本：`node scripts/verify-order-status-40-prod.mjs`（自动登录 + 调 API + 验证 UI）。

### 10.9 已消耗课时按期退（v3.7 Phase 7 partial 拆期）

**适用场景**：rolling 单已消耗 N 节但客户要退剩余的；或 seasonal 某期已消耗 N 节客户退学/缺时只想退未消耗那部分。

**核心算法（partial 模式）**：
```
理论退款学费 = floor(tuition × (periodHours - consumedHours) / periodHours)
理论退款教材 = textbookRevenueRecognized ? 0 : textbookPaid（C1，与整单退一致）
```

**审批通过后副作用**（拆期，与 full 整期退不同）：
1. **原期缩水**：`OrderItemPeriod` `periodHours: 30 → consumedHours(如 4)`，`tuition` 按比例缩到已消耗对应金额，`tuitionOriginal/tuitionDiscount` 同比例
2. **审计字段**：`originPeriodHours = 30`（原值保留）+ `splitFromTransferAt = now()`
3. **classId 置 null**：原期已上完不再排班
4. **refundedAt + refundAmount = actualAmount** 标已退
5. **ClassHour 同步**：`period/periodRemains` 净减 `remainsHours`；`tuition/tuitionRemains` 同步减 actualAmount；写 `ClassHourLedger(REFUND, description: "按期退费（拆期）...")`
6. **自动退原班**：调用 `detachStudentFromClassIfNoActivePeriod(tx, classId, studentId)` — 仅当学生在该班无其他活动期（refundedAt=null + order.status ∈ {5,10}）时 `ClassStudent.status: 1 → 2`
7. **教材**：已确认收入的期教材 `textbookPaid` 保留原值（财务上"已收"不退）

**操作步骤（销售/校管/前台）**：
1. 订单详情页 → 找到目标期 → 点「退未消耗」按钮（按钮文案在 `consumedHours > 0` 时自动变；未消耗仍是「退费」）
2. Dialog 显示：
   - **partial 黄色提示 banner**：「该期已消耗 N 节，将走拆期模式」+ 列出副作用清单
   - **每期理论值表格**：期号 / 已消耗 X/Y · 剩余 Z / 退学费（按比例） / 退教材（已确认时显示「已确认 不退」灰显） / 小计
   - **实际金额输入框**（默认 = 理论值，可改）
   - 差额规则与整单退完全一致（参考 10.5）
3. 提交 → 财务审批通过后副作用 1-7 全部执行

**禁忌**：
- ❌ 同期已有 pending refundType=2 工单（service 幂等守卫拒绝）
- ❌ `consumedHours === periodHours`（全消耗 → theoretical = 0，提交无意义；service 允许但金额 0）
- ❌ 已退过的期再退（refundedAt 已设）

**财务对账要点**：
- partial 模式 plan V2 结构：`{ mode: 'partial', perPeriod: [{ ...theoretical, needsSplit: true }], theoreticalTotal, actualTotal, difference, differenceReason }`
- 与整单退 OrderRefundPlan 字段对齐，财务审批 Dialog UI 可复用同样的表格 + 谈判金额渲染

**全期退完的连锁**：partial 退一个已消耗期 + 后续未消耗期全部 full 退 → 触发 `Order.status: 10 → 40` 终态（与 v3.2 全期退完口径一致）

---

## 十一、转期操作完整指南（v2.0~v2.3 + v3.7 Phase 7 拆期补满）

> **状态**：全量上线。v2.0~v2.3 支持未消耗整期转期（whole 模式）；v3.7（2026-05-17）解锁已消耗课时的拆期转期（partial 模式）。

### 11.1 转期触发条件矩阵

| 场景 | whole 转期 | partial 拆期转期（v3.7）|
|---|---|---|
| `Order.status ≠ 10` | ❌ 「订单未对账，无法发起转期」 | ❌ 同左 |
| `refundedAt` 已设 | ❌ 「已退费的期不可转」 | ❌ 同左 |
| **rolling 课程**（season=null） | ❌ 「rolling 不支持换季转期，仅可手动改班」 | ❌ 同左（v3.7 守卫保留） |
| 同期已有 pending transfer | ❌ 「该期已有待处理转期，请先撤销」 | ❌ 同左 |
| 目标 season + year 与源相同 | ❌ 「目标与源一致，无需转期」 | ❌ 同左 |
| 目标班级课程与订单课程不一致 | ❌ 「班级课程与订单课程不一致」 | ❌ 同左 |
| **教材换货 + 源期 textbookRevenueRecognized=true** | ❌ 「该期教材已确认收入，无法换季」 | ❌ 同左（partial 模式必然如此 → 强制同教材） |
| **未消耗（consumedHours = 0）**| ✅ **走 whole 路径（v2.0~v2.3）** | — |
| **已消耗（consumedHours > 0）+ 订单有完整目标季 ref 期** | — | ✅ **走 partial 路径（v3.7）** |
| 已消耗 + 订单内目标季无完整 ref 期 | — | ❌ 「未找到完整未动的 X 期作差价参考（已退/已拆的期不能作 ref）」 |

### 11.2 三种结算路径（whole 与 partial 共用）

| 档位（按 toSeason 推断） | 学费差价 priceDelta | 结算方式 |
|---|---|---|
| **same**（春↔秋 / 暑↔寒，同档）| 0（whole 整期不变价） | 立即生效 |
| **upgrade**（暑/寒 → 春/秋，便宜→贵）| > 0 | 创建金额锁定的"补差订单 OT*"（fake item，不污染 ClassHour），待客户支付后 cron 激活转期 |
| **downgrade**（春/秋 → 暑/寒，贵→便宜）| < 0 | 创建 `Refund(refundType=4)` 待财务审批，通过后激活转期 |

**v3.7 partial 模式的关键差异**：
- 按"待转金额" vs "新期满期金额"算 delta，而非按整期单价差
- **same 在 partial 模式下通常仍走 upgrade 路径**（因 transferredTuition < newPeriodTuition，必然需要补差）

### 11.3 partial 拆期算法（v3.7.2 重构 — 对齐整期转，不新建期）

设原期 P1：spring 30 节 ¥309.8 已消耗 4 节，目标 → autumn（ref P3：autumn 30 节 ¥309.8 未动）

**金额公式（preview 阶段）**：
```
transferredTuition = floor(309.8 × (30-4)/30) = ¥268.5    （未消耗部分对应学费）
newPeriodTuition  = 309.8                                  （目标满期金额 = ref.tuition）
priceDelta        = 309.8 - 268.5 = ¥41.3                  （补差，需客户付）
                  → settlementKind = upgrade
```

> **v3.7 → v3.7.2 设计修正**：v3.7 原方案是「原期缩水到 4 节 + 新建满 30 节补满期」，导致订单期数 +1 + 转期历史断链。v3.7.2 重构为**直接修改原期**（跟整期转 whole 完全一致），期数恒定。设计依据见 lessons #160。

**激活后执行**（settleTransferInTx — whole/partial 共用同一流程）：
1. **直接改原期 P1**（不缩水、不新建期）：
   - `P1.season = autumn / seasonYear = 2027`
   - `P1.periodHours = 30`（满期，不动）
   - `P1.tuition = 309.8`（满期金额 = ref.tuition）
   - `P1.consumedHours = 4`（**保留不动**，历史消耗）
   - `P1.classId = null`（退原班 + 待重选目标季班级）
   - `P1.splitFromTransferAt = now`（审计：标记本期发生过 partial 转期）
   - 教材保留原期不动（partial 模式必然 textbookRevenueRecognized=true）
2. **退原班**：调 `detachStudentFromClassIfNoActivePeriod`（学生在该班无其他活动期才 ClassStudent.status 1→2）
3. **ClassHour 同步**：仅 priceDeltaCents 净变化（periodHours 没变 → hoursDelta=0）
4. **合同处理**：复用 `voidAndReplaceAgreementsForPeriod` helper — 作废 P1 旧合同 + 给 P1 重生成新合同（与整期转一致）
5. **reseqOrderItemPeriods**：按时间线重排该 OrderItem 下所有期 seqNo（让 P1 自动排到 autumn 2027 的正确位置）
6. **转期历史**：PeriodTransfer 记录挂在 fromPeriodId=P1 上，UI 显示在 P1 当前位置

**财务 quirk（运营需理解）**：partial 拆期后 P1 的 `season` 已改为 autumn，已上 4 节 attendance 历史不动（仍指向 P1），但账面上看是"秋期消耗了 4 节"。这与整期转 whole 的财务归属一致。

**为什么不新建"补满期"？**整期转 whole 早就解决了「期数恒定 + reseq + 转期历史挂原期」三件事，partial 应该复用同一语义。v3.7 设计 P_new 是为了让账面"已消耗 vs 满期"分两条记录，但破坏了上述三件事。v3.7.2 选择跟整期转一致的简化路径 + 接受历史归属转移的 quirk。

### 11.4 操作 SOP

**销售/校管/前台**：
1. 订单详情页 → 找到目标期 → 点「转期」按钮（partial 模式按钮文案变「拆期转」）
2. Dialog 三栏对照（partial 模式 — 仅 UI 展示口径，**不代表实际拆 DB**）：
   ```
   ┌──────────────────┬──────────────────┬──────────────────┐
   │ 原期已上         │ 转后满期         │ 迁移 + 补差      │
   ├──────────────────┼──────────────────┼──────────────────┤
   │  4 节（保留）    │ autumn 30 节      │ 迁移 ¥268.5      │
   │ （历史不动）     │ 学费 ¥309.8       │ 补差 ¥41.3       │
   └──────────────────┴──────────────────┴──────────────────┘
   ⚠ 学生将自动退出原班级 cls_xxx
   ⚠ 转期后原期会直接变为 autumn 2027（不新建期，期数不变）
   ```
3. 选择目标季节 + 学年 + 目标班级（可空，事后再选）
4. 提交：
   - upgrade → 跳转补差订单详情页自动弹支付方式选择
   - downgrade → toast「退差金额已提交财务审批」
   - same partial 通常不会触发 — 见 11.2 备注
5. **客户支付补差订单（status 0→5）→ 立即激活转期**（v3.7.1 修复 lessons #159，原期 P1 即刻改 season + 课时账户即时增减 + 合同更新）；或财务审批退差通过 → 立即激活

**财务审批 partial downgrade**：
- 进「财务管理 → 退款审批」tab，看到 `refundType=4` 工单
- plan JSON 显示 partial 字段（consumedHours/remainsHours/keptTuition/transferredTuition）便于审计
- 通过后系统自动执行 settleTransferInTx + 触发新合同 PDF

### 11.5 撤销 pending transfer

仅 status=pending 可撤销（v2.1）：
- `upgrade`：将补差订单 status 改为 30 已取消
- `downgrade`：拒绝关联 Refund（approvalStatus=2）

调用：`/api/order-item-periods/[id]/transfer/cancel`，权限同发起。

### 11.6 转期 SQL 速查

```sql
-- 1) 查某订单的转期历史
SELECT pt.id, pt."splitMode", pt."transferKind", pt.status,
       pt."fromSeason" || pt."fromSeasonYear" AS "from",
       pt."toSeason" || pt."toSeasonYear" AS "to",
       pt."priceDeltaCents",
       pt."consumedHoursAtSplit",
       pt."newPeriodId",
       pt."createdAt"
FROM period_transfers pt
JOIN order_item_periods oip ON oip.id = pt."fromPeriodId"
JOIN order_items oi ON oi.id = oip."orderItemId"
WHERE oi."orderId" = '<order-id>'
ORDER BY pt."createdAt" DESC;

-- 2) 查所有 pending 转期（运维用）
SELECT pt.id, pt."splitMode", pt."transferKind", pt.status,
       pt."upgradeOrderId", pt."refundId", pt."createdAt"
FROM period_transfers pt
WHERE pt.status = 'pending'
ORDER BY pt."createdAt" DESC LIMIT 50;

-- 3) 找 partial 拆期后被缩水的原期（审计）
SELECT id, "orderItemId", "seqNo", season, "seasonYear",
       "periodHours", "originPeriodHours",
       "consumedHours", "refundedAt", "splitFromTransferAt"
FROM order_item_periods
WHERE "originPeriodHours" IS NOT NULL
ORDER BY "splitFromTransferAt" DESC LIMIT 50;

-- 4) 找 partial 转期建立的"补满期"
SELECT id, "orderItemId", "seqNo", season, "seasonYear",
       "periodHours", tuition, "transferredFromPeriodId"
FROM order_item_periods
WHERE "transferredFromPeriodId" IS NOT NULL
ORDER BY "createdAt" DESC LIMIT 50;
```

### 11.7 禁忌与边界

- ❌ **rolling 课程不支持转期**（仅可手动改班；service 层 + UI 双重守卫）
- ❌ **refundType=4（转期降差金额）不可谈判**（差价由 SKU 单价算出，谈判会破坏 OrderItem 金额一致性；如需谈判走撤销 transfer + 走 refundType=2 退期）
- ❌ **partial 模式不支持换教材**（原期教材已确认收入无法转出，强制同教材沿用）
- ❌ **partial 模式 ref 期必须是"完整未动"的期**（refundedAt + splitFromTransferAt 都为 null），否则金额算错
- ❌ **原班还有该学生其他活动期时不会退班**（detach helper 守卫）

---

## 文档维护

- **更新触发**：当 cancelOrder service / 状态机 / 角色权限矩阵 / 财务对账流程 变更时必须同步本文档
- **维护人**：负责订单模块的工程师
- **关联文档**：
  - `tasks/lessons.md` —— 历史踩坑沉淀（Phase 3 关键条目 #112-118）
  - `tasks/todo.md` —— Phase 2/3 详细任务清单
  - `docs/user-manual.md` —— 全功能用户手册（订单模块为本手册的子集）
  - `docs/deploy-guide.md` —— 部署/Cron/迁移操作指南
- **Changelog**：
  - **v3.7.2（2026-05-17）** partial 转期对齐整期转，不新建期（lessons #160）：
    - **bug 现象**：partial 拆期转期后订单期数 +1 — 原期 #1 缩水到 4 节还在，新期 #6 满 30 节单独存在，转期历史无反向链
    - **根因**：v3.7 设计 partial 算法时引入"补满期"P_new，破坏整期转 v2.2 早就解决的「期数恒定 + reseq + 转期历史挂原期」
    - **修复**：settleTransferInTx partial 分支重写跟 whole 完全对齐 — 直接 update 原期 (season + periodHours 满期 + tuition 满期金额 + consumedHours 保留 + classId null + splitFromTransferAt 审计) + 复用 voidAndReplaceAgreementsForPeriod helper + reseq；不再新建期
    - **存量迁移**：admin API `POST /api/admin/migrate-partial-merge-back`（settings:write）扫 `splitMode=partial && newPeriodId != null` 把新期字段 merge 回原期 + 迁移合同 + 删除新期 + reseq；脚本 `migrate-partial-merge-back-prod.mjs`
    - **schema 字段保留**：originPeriodHours / transferredFromPeriodId / newPeriodId 不 drop（保留作 v3.7 数据审计），新代码不写入
    - **验证**：vitest 42/42（含 transfer-activate-on-pay T1 断言改为原期 season 已转）；prod 存量 1 单（O20260514690946）成功合并 → 6 期回到 5 期 + 时间线排序正确
    - lessons sink: #160
  - **v3.7.1（2026-05-17）** 补差订单支付即激活转期（一致性修复 + lessons #159）：
    - **bug 根因**：v3.5 lessons #135 把课时入账推前到 status=5 但漏改转期激活路径；补差订单支付（status=5）后 PeriodTransfer 仍 pending，须等 T+1 财务对账才生效，导致用户看到课时账户没增加 + 新期没建立 + 合同没更新
    - **修复**：抽 `tryActivateTransfersForOrder(tx, orderId)` helper，4 处 status 进入 5 路径统一接入（createOfflinePayment / handleWechatNotify / handleAlipayNotify / simulatePaymentSuccess），原 status=10 路径保留作幂等兜底
    - **prod 存量修复**：admin API `POST /api/admin/repair-pending-transfers`（settings:write）扫所有 PeriodTransfer.status=pending && upgradeOrder.status≥5 主动激活；脚本 `scripts/repair-pending-transfers-on-pay-prod.mjs` 支持 DRY_RUN + --apply 二段确认
    - **影响**：whole + partial 两路径都受益
    - **验证**：vitest 13/13 integration（新增 transfer-activate-on-pay 2 case：T1 offline 支付即激活 partial transfer 8 项 DB 副作用 + T3 幂等性）
    - lessons sink: #159
  - **v3.7（2026-05-17）** Phase 7 已消耗课时拆期补满 — 退费/转期 + 谈判金额对齐 + 退期退班：
    - **partial 退费**：refundType=2 plan V2（含 mode='partial' / perPeriod 理论值 / actualAmount 谈判 / OVER 二次确认 / 差额原因 ≥10 字），与整单退 refundType=3 完全对齐；rolling 和 multi-seasonal 共用同一服务路径
    - **partial 拆期转期**：previewTransfer + transferPeriod 加 partial 分支：原期 periodHours 缩水到 consumedHours（写 originPeriodHours 审计）+ tuition 缩水 + classId 置 null + 新建"补满期"承载满目标课时（迁移 + 补差）+ ClassHour 净增 + 合同作废重签 + reseq seqNo
    - **退期=退班**：退费/转期审批通过后自动调 `detachStudentFromClassIfNoActivePeriod` helper — 仅当学生在该班无其他活动期才 ClassStudent.status 1→2（避免误退）
    - **教材规则不变**：已确认收入的期 textbookPaid 留原期（C1，与整单退完全一致）
    - **partial ref 期守卫**：previewTransfer / activatePendingTransfers / completeDowngradeTransfer 三处查 ref 期都排除 refundedAt + splitFromTransferAt 已设的期（防止用缩水后 ref 算错满期金额）
    - **partial 模式下 same 必走 upgrade**：拆期算法下 transferredTuition < newPeriodTuition 必然成立 → priceDelta > 0 → upgrade（与 archetype kind 解耦，按 priceDelta 符号决定结算）
    - **不支持的场景**：rolling 课程仍不支持转期；refundType=4 转期降差金额不可谈判；partial 模式不支持换教材
    - **schema 变更**：OrderItemPeriod 加 3 字段（originPeriodHours/splitFromTransferAt/transferredFromPeriodId）+ PeriodTransfer 加 3 字段（splitMode/consumedHoursAtSplit/newPeriodId），migration `20260516180000_add_partial_split_for_refund_transfer` 全部可空无回填风险
    - **UI 改造**：order-items-card 按钮文案区分「拆期转」「退未消耗」+ PeriodRefundDialog 按整单退模板重写 + PeriodTransferDialog 加 partial 三栏对照
    - **验证**：vitest unit 29/29 + integration 11/11 + prod E2E 18/18 全绿（含 DB 层断言 P1 缩水 + 退班 + ClassHour 净减 + PeriodTransfer.splitMode=partial + 新期建立 + transferredFromPeriodId 链）
    - **重构后续**：去重了 calcOrderRefundPerPeriod / approvePeriodRefund 退班调用 / transferPeriod upgrade-downgrade helper / negotiableRefundFields 公共 zod 字段
    - lessons sink: #158「partial 模式 same 必走 upgrade 算法陷阱 + ref 期守卫差点踩 bug」
  - **v3.2（2026-05-12）** Order.status=40「已退费」终态 + 按期退两步审批：
    - **按期退两步审批**：Dialog 删「立即审批」第 2 步改单步「提交申请」；财务在 `/finance?tab=refunds` 看到 refundType=2 工单（橙色「按期退」Badge）+ 期数明细表格；PATCH `/api/refunds/[id]?action=approve` 加 refundType=2 分支分发到 `approvePeriodRefund`。修复 sales/campus_admin/finance 三角色权限组合死锁
    - **status=40 终态**：approveOrderRefund 直接 10→40；approvePeriodRefund 聚合 `count refundedAt is null = 0` 才 10→40（否则保持 10 = 部分退）；4 处退费入口 + cancelOrder + deleteOrder 都加 40 拒绝守卫；STATUS_MAP 全仓加 40
    - **UI 复合 Badge**：status=40 主 Badge「已退费」+ 副 Badge「整单退/按期退（全）」（区分 source：payment.refunds 是否有 refundType=3+approval=1）；status=10 部分期已退 Badge「部分退费 X/Y」（amber 黄）
    - **listOrders 扩字段**：items.periods.refundedAt + payment.refunds.refundType 摘要，前端聚合渲染
    - **期级按钮一致性**：refundedAt 已设的期，退费/选班/转期/改班 按钮全部 disabled + title「该期已退费」；退费按钮文案变「已退费」
    - **报表口径不变**：paidOrderCount [5,10,20] / reconciledOrderCount [10,20] 40 移出（已退完客户不再持有付款，对账营收不能虚高）
    - **存量数据修复**：admin API `POST /api/admin/backfill-order-status-40` 一次性回填，prod 首跑修复 3 单
    - lessons sink: #129「同一会话直接审批反模式」+ #130「status=40 终态守卫审计清单」
  - **v3.1（2026-05-12）** 审批拒退 refundType=5 闭环：
    - 「审批被拒+客户已扣款」死锁态识别（status=5 + approvalStatus=3 + reviewStatus=3）
    - `rejectOrder` 已扣款分支自动建 `Refund(refundType=5)` 工单（幂等）
    - 新增 `approveApprovalRejectedRefund` service：Payment 10→20 + Order 5→30（cancelReasonCode="approval_rejected_refunded"）+ ClassHour 全回收 + 释放 Coupon/PromotionCode/Deposit
    - 订单详情独立红 banner +「前往退款审批」按钮（链接 `/finance?tab=refunds`）
    - 财务页 `?tab=` URL 参数支持
    - 财务退款审批列表「审批拒退」红色徽章 + 弹窗显示原订单/支付方式/渠道单号/审批拒绝理由
    - 举一反三：补 `status=5 && reviewStatus=3 && approvalStatus≠3` 对账异常独立 banner
    - 存量修复脚本 `scripts/repair-approval-rejected-deadlocks.mjs`（DRY_RUN + APPLY）
    - lessons sink: #127「reviewStatus=3 + outbox 告警不是闭环」+ #128「新增 refundType 全仓同步清单」
  - **v3.0（2026-05-07）** 状态机时代统一命名 — 含 Phase 3 + Phase 4 全套：
    - 引入 `Order.status=5`「已支付待对账」中间态
    - 三种支付方式统一两步制 + 财务对账闭环 + 在途资金看板
    - 取消订单时未消耗课时自动回收 + 回调防复活
    - 整单退费（多期 SKU 一键退）+ 谈判型退款 + 多退 OVER 确认
    - 退费唯一入口收紧到 status=10
    - 报表口径拆分客户视角 / 财务视角
  - **v1.1（2026-05-06）** Phase 2 灰度 — 软冻结 + 撤销窗口 + Outbox + 24h 自动取消（前一代）
  - **v1.0（2026-05-04）** Phase 1 — 取消订单基础能力 + 审计 + 8 项原因码（前一代）
