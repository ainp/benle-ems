# 待完善 / 待迭代 全域盘点（Pending Iterations Audit）

> 生成日期：2026-06-14
> 性质：对全仓做地毯式扫描后，盘点所有「半成品 / 占位 / 待迭代 / 铁律未落地」的痕迹，按优先级归类，供后续查阅与排期。
> 扫描口径：`src` + `ems-mini/src` 的 TODO/FIXME/中文待办标记 + `tasks/plan_*.md` 勾选状态 + `docs/` + `MEMORY.md` 的 ⚠️ 标记。

---

## 〇、已决定 / 已澄清（不要再当待办）

| 项 | 状态 | 依据 |
|---|---|---|
| **Sentry 错误追踪** | ❌ **决定不接入**（2026-06-14 用户拍板） | 已从 `CLAUDE.md` 铁律删除（原 #7）。错误观测保持 `console.error` + docker logs。`outbox-handlers.ts` 的 3 处 `TODO(Sentry 接入后)` 与 `docs/order-operations-guide.md`「接入后告警」文案 → 永久现状：告警停留在日志级。 |
| **Umami 产品分析** | ❌ **决定不接入**（2026-06-14 用户拍板） | 已从 `CLAUDE.md` 铁律删除（原 #8）。 |
| **RLS 改非 superuser（阶段 7）** | ✅ **已 prod 上线** | commit `96c75de`；`docker-compose.prod.yml:146` 已切 `ems_app`。MEMORY 索引里「独立项待办」的说法滞后，已不成立。 |
| **微信/支付宝多商户在线支付 + 收入轮换 + 清分台账（P1+P2 整套）** | ✅ **已实现并上线**（Codex 复审纠正：原审计误列为未做） | per-账户凭证（`lib/wechat-pay.ts:getConfig(credentialRef)` 读 `MERCHANT_{ref}_WECHAT_*`）+ accountId 回调路由（`/api/payments/{wechat,alipay}/notify/[accountId]`）+ `resolvePayeeAccount` 轮换+限额 + 回调 accountId 安全校验 + P2-B 清分台账（`lib/inter-entity-settlement.ts`，回调触发 `recordInterEntitySettlement`）+ P2-C 双口径（`payeeCampusId ?? bookingCampus`）。⚠️ `plan_payment_multi_merchant.md` 勾选状态**严重滞后**——未勾项均为**验证/测试项**，实现代码早已落地。 |
| **UI 品牌化 v2 / 空态档1 / 导航 IA / 语义色** | ✅ **已落地验证** | `plan_ui_ux_upgrade.md`、`todo_ui_empty_states.md`。 |
| **班级/排课/考勤迁移（Phase 8）** | ✅ **已 prod 上线** | 15 校区班级 1730+143 / 考勤 337899+39416。`plan_p8_teaching.md`。 |

> ✅ **已彻底清理（2026-06-14，用户拍板）**：`CLAUDE.md` 铁律 + `INSTRUCTIONS.md`（监控条重编号 + 删 `SENTRY_DSN`/`UMAMI_WEBSITE_ID` env 行）+ `src/lib/cron/outbox-handlers.ts`（兜底注释改写 + 删 3 处 `TODO(Sentry)`）+ `docs/order-operations-guide.md`（4 处「接入后告警」→「停留日志级」）+ `docs/cron-catalog.md`（1 处）+ `tasks/todo.md`（未勾待办标注「已取消」）。
> **刻意保留**：带时间戳的历史快照档案（`system_audit_report.md` / `second_pass_audit_report.md` / `tasks/lessons.md` / `MEMORY.md` 的历史段）—— 它们是「当时记录」，篡改会破坏工程可追溯性。

---

## 🔴 P0 — 阻塞「真正全量上线」的闭环缺口

### P0-1 数据迁移仍停在「试迁移」，正式切换未执行
- **现状**：`tasks/plan_migration_cutover_sop.md` 已写好 Runbook，但正式切换（冻结旧系统 → 全链重跑补漂移 → 校验全绿 → 切流量）**未执行**。
- **风险递增**：旧系统从未停写，快照后增量漂移持续累积。2026-06-12 实测：新增 学生 219 / 线索 224 / 订单 83 / 排课 25，**每天增长**。拖延有成本。
- **可行性**：所有迁移脚本天然支持重跑（idmap + DB 自然键双层幂等），SOP 可执行。
- **下一步**：按 SOP §1 前置条件逐项确认 → 选试运行校区 → 同步运行一个月观察 → 全量切换。

### P0-2 小程序前端代码尚未发布
- **现状**：后端已上线但 `ems-mini` 前端未 build/提审的功能：
  - 工作台 + 设置重构（MEMORY: 小程序 UI/UX 重构）
  - 校英 SchoolIn 销售校友查询
  - 作业图片批注（双端可批注）
  - 一手机号多家长绑定
- **影响**：家长/老师在小程序里**用不到**这些已完成的后端能力。
- **下一步**：`cd ems-mini && npx taro build --type weapp` → 微信开发者工具上传体验版 → 提审。

---

## 🟠 P1 — 重要业务功能缺口

> ⚠️ **两轮更正记录（Codex 复审，均为首版误判）**：
> 1. 原把「多商户在线支付」列为未做 —— 误判，代码早已上线（信了 `plan_payment_multi_merchant.md` 滞后的勾选状态）。已移至「已实现」区。
> 2. 原把「支付宝在线支付」列为「UI 未开放」 —— **又一次误判**：我引用的 `src/app/(dashboard)/orders/[id]/payment-dialog.tsx` 是**零引用死代码**；真实组件是 `src/components/payment-dialog.tsx`（`orders/[id]/page.tsx:15` 引用），支付宝**端到端完整**（可点按钮 line 309 + `startOnlinePayment("alipay")`→`/api/payments/alipay` + 多账户轮换选择 line 348-383 + 支付宝二维码 line 495-510）。**支付宝已上线**，从缺口移除；死代码组件列入 P2 清理项。
> 下列为对着**实际调用链**逐条复核后的真实缺口。

### P1-1 在线退款：lib 有能力，业务流未接入（仍靠线下打款）
- **位置**：`src/services/finance-refund.service.ts:283`（`approveClassHourRefund`）。
- **现状**：微信退款 API（`lib/wechat-pay.ts` `createRefundOrder`）与支付宝退款 API（`lib/alipay.ts:280` `createAlipayRefund`）**两者均已在 lib 实现**，但**全仓无任何 service / job 调用**（精确 grep 零调用点）。退款审批通过仅做账务记账（`Refund.status=0` 未打款 / `Payment.status→20`），**不触发真实线上退款**，实际打款靠财务线下手动。注释明写「后续迭代接入线上退款时置为 10」。

### P1-2 微信通知迁移共存方案未落地
- **位置**：`docs/wechat-notify-migration-coexistence.md`（未纳入 git），状态=「讨论中，待用户确认」。
- **现状**：新旧系统并行期共用旧服务号给家长发通知的方案已成型，**未落地**（不改任何代码）。

---

## ⚪ P2 — 打磨 / 已知限制（按需，多数刻意搁置）

| # | 项 | 位置 | 说明 |
|---|---|---|---|
| P2-1 | mini 财务工作台仅占位 | `src/services/mini-workbench.service.ts:132` | badge=0，无实际内容 |
| P2-2 | mini 家长「已读」标记未做 | `src/services/mini-workbench.service.ts:68` | 未读已批改数永远显示 0（先 0 避免数字永不归零误导） |
| P2-3 | 空态档2 部分图表/widget 空态 | `tasks/todo_ui_empty_states.md` | data-list / today-schedule / bar-comparison / reports 表格图表空态约 5-6 项 |
| P2-4 | 字体规范未落地 | `tasks/plan_ui_ux_upgrade.md:161` | Noto Sans SC + Nunito + tabular-nums，v2 刻意未做，待后续单独小步推进 |
| P2-5 | 多 Organization 用户暂不支持 | `src/lib/with-auth.ts:95`、`src/lib/mini-auth.ts:114` | RLS 单值上下文；prod 单租户 org=1，风险面小 |
| P2-6 | schoolin 性能扩展 | `src/services/schoolin.service.ts:81,245` | 全表 GROUP BY + 嵌套 OR relation filter；已标阈值（SchoolDict > 5k / 数据量起来后改 raw SQL） |
| P2-7 | 七牛 AK/SK docker env 明文 | MEMORY ⚠️ | 后续考虑 docker secrets（MerchantAccount 私钥已走 sops 路线 A） |
| P2-8 | 空态档3 分步 tour / 首登 welcome | `tasks/todo_ui_empty_states.md` | 已判定过度设计，**倾向不做** |
| P2-9 | ✅ **已删除（2026-06-14）** | ~~`src/app/(dashboard)/orders/[id]/payment-dialog.tsx`~~ | 零引用旧支付弹窗（支付宝仅占位「待开通」、无多账户逻辑），真实组件是 `src/components/payment-dialog.tsx`。本审计两次误判皆源于它，已删除。 |

---

## 总评（Staff Engineer 视角）

核心业务闭环已非常完整（订单状态机、退费/转期、RBAC、RLS 多租户、报表、迁移工具链都扎实）。剩余项不是「bug 待修」，而是两类：

1. **走向全量生产的最后一公里** —— P0-1 迁移正式切换 + P0-2 小程序发布。**最该优先**，且迁移漂移每天变大，拖延有成本。
2. **小幅接通 + 战略增量** —— 多商户在线支付、支付宝在线支付均**已上线**；真实剩余仅 P1-1 在线退款接业务流（lib 已有微信/支付宝退款 API）、P1-2 微信通知共存（待拍板）。均为小到中等增量，非大工程。

P2 多为刻意搁置或低风险已知限制，按需处理即可（新增 P2-9 死代码清理）。

---

### 复核方法论备注（教训，被 Codex 连抓两次）

本审计首版连续两次把**已上线功能误列为缺口**：
1. 据 `plan_*.md` 勾选状态判定 → 多商户在线支付误列未做（plan「验证项」从不回勾，勾选严重滞后于代码）。
2. 据**死代码组件**判定 → 支付宝误列「UI 未开放」（引用了零引用的旧 `[id]/payment-dialog.tsx`，而非真实的 `components/payment-dialog.tsx`）。

**双重教训**：
- 判定「是否实现」必须以**实际调用链**（谁 import / 谁调用 / 路由是否挂载）为准；plan 勾选与单个组件文件都只是线索，不作结论。
- 引用某文件作为「证据」前，先确认它**不是死代码**（`grep` 它被谁 import）。
- 与 lessons #141「半成品接通」互补：plan 未勾 ≠ 未实现；某组件是占位 ≠ 功能未实现（可能是死代码，真实组件已完整）。
