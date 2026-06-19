# TODO：迁移订单 businessType（招新/续费）正确归位

> 触发（2026-06-18 用户）：旧系统续费单迁移后全变招新（`05_orders.ts:228` 写死 `businessType:"new"`）。
> 用户拍板 **方案 A**：复用新系统自己的续费判定规则（`autoJudgeOrderBusinessType`：同 `course.categoryId` 历史已支付课时 rolling≥40 OR seasonal≥30），在迁移时按「该订单创建时点之前」的历史判定。
> 关联：[[reset-remigrate-on-code-change]]（改完用户全链重迁）。

## 已查清的事实（只读调研）
- `05_orders.ts:228` 硬编码 `businessType:"new"` → 所有迁移订单成招新（根因）。
- 旧库无干净「续费」布尔字段（operate_type 混用、trade_achievement_tag 多用途乱标签）→ 不从旧字段迁。
- 新系统权威规则在 `src/services/discount-eligibility.ts:autoJudgeOrderBusinessType`：
  - 整单所有 `course.categoryId` 都续费 eligible 才 renew；任一不达标→new；纯商品→new。
  - 历史口径：该生同 category 已支付(status∈5/10/20、未删)订单项，按 sku.seasonality 分 rolling/seasonal，门槛 rolling≥40 OR seasonal≥30（门槛存 SystemConfig，默认 40/30）。
- **关键陷阱**：部分迁移历史项丢了 skuId（戏剧 195 项/16000 课时），live 规则要求 skuId≠null 会漏计 → 订单 A 的 80 课时历史数不到、错判 new。
  - 证实 `sku.seasonality='rolling' ⟺ OrderItemPeriod.season IS NULL`、`'seasonal' ⟺ season 有值`（100% 一致），且每订单项恰好 1 期。
  - **解法**：迁移判定用 `OrderItemPeriod.season`（恒有值、与 sku.seasonality 在有 sku 项上完全一致）判 rolling/seasonal，历史项只要有 courseId 即计（不要求 skuId），对历史课时零漏计。
- 跨校区订单（学生主校区 A、在 B 下单，order.campusId=B）历史跨 dept → `05x` 必须在**全量迁完后全局跑**，按 studentId 全局查历史（不能 per-dept 中途跑）。

## 实施清单
- [x] `src/lib/renew-threshold-constants.ts`（新）：keys + 默认 40/30 + RENEW_HISTORY_ORDER_STATUSES（client-safe，零 prisma）。
- [x] `src/services/discount-eligibility.ts`：改为 import 上文件 + 保持 re-export（system-config.service import 不破坏；tsc 0 错）。
- [x] `scripts/migrate-legacy/05x_backfill_business_type.ts`（新）：--dept 处理本校区订单，按 studentId 全局历史 + 时点过滤；季节用 OrderItemPeriod.season（兜丢 sku 项）；UPDATE-only、幂等、跳过 businessTypeOverride；runInTx 原子。
- [x] `scripts/migrate-legacy/migrate-all.ts`：主链+sweep+08g 之后、汇总之前，加全局 `05x` 收尾（apply && !sweepOnly，遍历全部已迁 dept；--prod 带 --skip-backup）。
- [x] `scripts/verify-business-type-migration.ts`（新）：实锤(A/B=续费) + 反向(无在先历史=招新) + 不变量 + 纯商品=招新 + DB一致性。
- [x] tsc 0 错。
- [x] dev 验证：verify 8/0 全绿（全量 21588 单：期望续费 8835 / 招新 12753；A/B 实锤=续费；反向样本=招新；不变量成立）。
- [x] 05x 写入器端到端：dept 119 跑 05x --apply（idmap 临时对齐 prod 后还原），A/B 在 DB 翻成 renew（797 单续费）。
- [x] **Codex stop-review 修复：写入范围收窄**——05x 原按 `campusId` 全量扫会改到上线后真实下单/人工单；改为仅处理 `05_orders` idmap 的 order 映射值（本次迁移创建的订单），与 06m 限定迁移实体同源。复验：idmap 迁移单数 1666 = 印象城在库订单数，A/B 仍正确翻续费，verify 8/0。
- [ ] 【用户】全链重迁（prod 重置重迁，05x 已并入 migrate-all 自动跑 → dev 镜像）。

## 验证证据（dev，2026-06-18）
- `verify-business-type-migration.ts`：**8 通过 / 0 失败**。
- 实锤：林煜俊 o202606172119571 / 薛弈新 o202606131854371 → DB businessType 已为 **renew**。
- ⚠️ dev 现态：仅 dept 119 应用了 05x（验证用），其余 dept 仍为 new；用户重迁/重镜像后全量归位（dev 为 throwaway 镜像，不影响 prod）。

## 关键设计说明（备查）
- 旧库无干净「续费」字段（operate_type 混用、trade_achievement_tag 多用途）→ 不从旧字段迁，改用新系统规则（用户选 A）。
- 季节判定用 OrderItemPeriod.season 而非 sku.seasonality：迁移历史项可能丢 skuId（戏剧 195项/1.6万课时），实证 `rolling⟺season=NULL / seasonal⟺season有值`（100% 一致，1项1期），用 period.season 对历史课时零漏计。
- 必须全局跑（migrate-all 收尾）：跨校区订单历史跨 dept，按 studentId 全局查 + 订单创建时点过滤。
</content>
