# 正式迁移切换 SOP（Runbook）

> R2 产物（方案见 `tasks/plan_migration_review_system.md`）。回答用户最初痛点「没有规划、没有文档」。
> 适用：从「试迁移」（旧系统仍在运营、prod 持续接受新数据）切到「正式上线」（流量切到新系统、旧系统冻结/退役）。
> 关联：`tasks/review_migration_silent_drops.md`（残留盘点）、`scripts/migrate-legacy/README.md`（编排器/铁律）。

---

## 0. 核心命题：增量漂移

旧系统从未停写，迁移快照（试迁移那次跑迁移的时刻）之后的新数据持续累积。2026-06-12 盘点实测：快照后旧系统新增学生 219 / 线索 224 / 订单 83 / 排课 25（且每天增长）。

**这些不是 bug，是「试迁移 ≠ 正式切换」的必然差量。** 阶段内 skip 计数器**捕获不到漂移**（迁移脚本跑的时候这些行还不存在）。唯一可靠的补法是：**切换日冻结旧系统写入 → 全链重跑（idmap 幂等，自动只补新增）→ 校验面板全绿 → 切流量**。

所有迁移脚本天然支持重跑（idmap + DB 自然键双层幂等），这是本 SOP 可行的前提。

---

## 1. 前置条件（切换前 1 周内逐项确认）

| # | 检查项 | 命令/方法 | 通过标准 |
|---|---|---|---|
| 1 | 代码 = 最新 | `git log --oneline -5 scripts/migrate-legacy/` | 含 R1（05 global 兜底）+ R3（worklist + 02/05 orphans-only） |
| 2 | schema 无漂移 | `npm run db:check-drift` | 「✅ 完全一致无漂移」 |
| 3 | 字典就绪 | prod 各城市 SchoolDict 已导入（系统设置 UI） | 各迁移城市字典非空 |
| 4 | 旧系统可冻结 | 与运营确认冻结窗口（建议夜间 2~3h） | 有明确冻结时段 + 通知 |
| 5 | 别名复核稿最新 | `_review/` + `school_alias_reviewed.d*.csv` | 各 dept reviewed 已终审 |
| 6 | prod 备份可用 | VPS `/opt/ems/backups/` 有近期快照 | 编排器首阶段会自动 pg_dump，确认磁盘够 |

---

## 2. 切换 Runbook（时间线）

### T-1 天：预跑（缩小冻结窗口）

旧系统**不冻结**，先跑一遍全链把已有增量消化掉，使 T0 冻结期内要补的增量体量最小。

```bash
# 开 prod 隧道 + 取凭证（见 README）
ssh -f -N -L 15432:127.0.0.1:21432 deploy@ems.ben-le.cn
export PROD_DIRECT_URL='postgresql://<user>:<pwd>@127.0.0.1:15432/<db>?schema=public'

# 全 15 校区全链重跑（migrate-all 内部对每个 dept spawn migrate-campus，idmap 幂等只补新增）
npx tsx scripts/migrate-legacy/migrate-all.ts --apply --prod --force-rerun
```

预跑后跑校验面板（§3）记录基线残留。

### T0：冻结 + 全链重跑 + 增量补迁

1. **冻结旧系统写入**（运营操作：停止旧系统下单/建档入口，或 DB 层只读）。记录冻结时刻。

2. **全链重跑**（同 T-1 命令）。冻结后旧库不再变 → 这次重跑后新旧完全一致。

3. **跨 dept 增量补迁**（per-dept idmap 的跨 dept 引用，必须在全链重跑后补）：

   ```bash
   # 05 跨校区订单（学生主校区在他 dept）— R1
   for d in 113 114 115 116 117 118 119 120 121 122 123 124 125 126 127; do
     npx tsx scripts/migrate-legacy/05_orders.ts --dept=$d --orphans-only --prod --apply
   done
   # 连带：支付重跑 + 课时回链 + 订单期选班
   for d in 113 114 115 116 117 118 119 120 121 122 123 124 125 126 127; do
     npx tsx scripts/migrate-legacy/06_payments.ts --dept=$d --prod --apply
   done
   npx tsx scripts/migrate-legacy/patch_link_classhour_orders.ts --prod --apply
   for d in 113 114 115 116 117 118 119 120 121 122 123 124 125 126 127; do
     npx tsx scripts/migrate-legacy/08f_backfill_period_classid.ts --dept=$d --orphans-only --prod --apply
   done
   # 08b/08e 借读补迁（教务层跨校区）
   # 02 漏迁员工补迁（见 §5，需先确认范围）
   ```

4. **课时账户 courseId 对账**（06m 解析链 + patch v2）：

   ```bash
   npx tsx scripts/migrate-legacy/patch_backfill_classhour_courseid.ts --prod --apply
   ```

5. **校验面板**（§3）。**全绿才放行切流量。** 任一 FAIL → 排查、修复、重跑相关阶段，不切流量。

6. **切流量**：DNS/网关切到新系统。旧系统保留只读一段时间（应急回查）。

---

## 3. 校验面板（放行 gate）

每项检查 + 通过标准。工具：`scripts/migrate-legacy/_explore/silent-drop-inventory.mjs`（候选 vs idmap 全量对账）。

```bash
TARGET=prod node scripts/migrate-legacy/_explore/silent-drop-inventory.mjs
TARGET=prod node scripts/migrate-legacy/_explore/silent-drop-drill3.mjs   # 跨校区残留归因
```

| 检查项 | 通过标准 | FAIL 处置 |
|---|---|---|
| 03 学生残留 | 冻结后 = 0（漂移已被重跑补） | 残留>0 且学生在职 → 03 重跑 |
| 05 订单残留 | 跨校区 = 0；其余仅测试号（学生已删）+ 真未迁（查 worklist） | 跨校区>0 → 05 orphans-only;真实单未迁 → 查 `_review/05_orders_skip_no_student_*` 逐条核 |
| 05 订单项 | 已迁订单 item 残留 = 0 | >0 → catalog 漏建课程，补 06_products |
| 已支付缺 Payment | `SELECT count(*) FROM orders WHERE status>=10 AND "payPrice">0 AND NOT EXISTS(SELECT 1 FROM payments WHERE "orderId"=orders.id)` = 0 | >0 → 06_payments 重跑 |
| 金额不变量 | `tuition + textbookPaid = payPrice` 违例 = 0 | >0 → 05 数据脏，查具体单 |
| 06m courseId | `courseId IS NULL AND deprecated=false` 有余额 = 0 | >0 → patch_backfill_classhour_courseid 重跑 |
| 04 nullSales | 销售归属仍 null 的 lead 仅限「确认不迁的员工」 | 高 → 先补 02 漏迁员工（§5）再重跑 04 |
| 02 noRole | `_review/02_users_no_role_*` 已人工确认（指派或确认无需登录） | 未确认 → 运营逐条处理 |
| RLS 隔离 | `p3_tenant_isolation.ts --dept=<加盟>` 全绿 | FAIL → 查 organizationId 归属 |
| schema 漂移 | `npm run db:check-drift` 一致 | 漂移 → 修 migration |

---

## 4. 增量补迁清单（哪些必须 orphans-only，为什么）

per-dept idmap 的「跨 dept 引用」全链重跑补不上（每个 dept 只认本 dept idmap），必须 orphans-only 全局兜底：

| 阶段 | orphans-only 补什么 | 同根 |
|---|---|---|
| 05_orders | 跨校区订单（学生主校区在他 dept） | lessons #286 |
| 02_users | 漏迁员工（早期 idSet 未纳入 dept 全员） | §5 |
| 08b/08e/08f | 跨校区借读（班级/考勤/订单期） | lessons #222 |

**正常全链重跑已含 global 兜底的阶段**（04 newUser / 05 mapStudent / 08f）：代码层已修，重跑即生效，orphans-only 仅用于「只补不动已迁」的精准增量。

---

## 5. 02 漏迁员工补迁（待运营确认范围后执行）

2026-06-12 量化：早期 02 代码漏迁 **15 名员工**（idSet 未纳入 dept 全员），其中 7 名有业务引用（莫颖韬Eric 206 单/103 线索最重）。导致 04 nullSales 139 条 + 订单 sellerId 丢失。

```bash
# 各 dept orphans-only 只补漏迁的（跳过已迁，绝不 update 覆盖运营态）
for d in 113 114 115 116 118 119 120 121; do
  npx tsx scripts/migrate-legacy/02_users.ts --dept=$d --orphans-only --prod --apply
done
# 补迁后重跑 04/05 回填 salesUserId/sellerId
```

**待运营确认**：① 离职员工（status=1，如莫颖韬/李楚贤）是否需进系统；② 旧 ID=1「本乐戏剧」dept101 是总部默认账号（87 单引用），dept101 不在迁移范围，orphans-only 会把它建到某引用校区——需决定是否排除或单独处理。

---

## 6. 08 防误重跑守卫与 `--force-rerun`

08a~08f 有「已上线防误重跑」守卫（lessons #266）：08a-08d upsert 会**覆盖**上线后改名/改状态、08e 先删后插会**删上线后新点的名**、08f reset 会**冲掉选班/消耗**。守卫在首阶段 fail-fast。

**正式切换日的语义是「旧系统是唯一真相源，覆盖正确」**，故全链重跑教务层必须显式 `--force-rerun`（migrate-all/migrate-campus 透传给全部 08 阶段）。

⚠️ **边界**：`--force-rerun` 仅在「新系统教务层尚无独立运营数据」时安全。若切换前新系统已被试用（建了班/点了名）→ 重跑会抹除。切换前用 `silent-drop-inventory` 确认新系统教务表无「非迁移产生」的运营数据（按 createdAt 分布辨识，见 plan_p4 §九的 prod 零业务判定法）。

---

## 7. 回滚预案

- 每个 prod 写阶段首步自动 `pg_dump`（`ensureProdBackup`），落 VPS `/opt/ems/backups/`。任一快照都是整库有效回滚点。
- 切流量前：保留旧系统只读、DNS TTL 调低（便于快速切回）。
- 切流量后发现严重问题：DNS 切回旧系统（旧系统冻结期数据未变，切回无损）；新系统问题数据用 pg_dump 快照回滚后重迁。
- **不可逆操作**（旧系统退役、删快照）须在新系统稳定运行至少 1~2 周后再做。

---

## 附：一页纸速查

```
T-1  预跑：migrate-all --apply --prod --force-rerun  → 校验记录基线
T0   ① 冻结旧系统写入（记录时刻）
     ② migrate-all --apply --prod --force-rerun（全链重跑补漂移）
     ③ orphans-only 补迁：05→06→patch_link→08f（+02 待定）
     ④ patch_backfill_classhour_courseid（课时 courseId 对账）
     ⑤ 校验面板全绿（silent-drop-inventory + drill3 + SQL gate）
     ⑥ 切流量；旧系统留只读
回滚  pg_dump 快照（每阶段自动）+ DNS 切回旧系统
```
