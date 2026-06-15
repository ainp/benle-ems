# 旧系统数据迁移工具集

迁移驱动开发的核心资产：把任意旧系统校区「一键 dry-run→对账→apply」迁入新系统。
珠峰(114) 已作为模板验证；换校区只需登记 config + 准备 B 类业务数据 + 一键编排。

**第一轮总结 + 未来真正迁移 playbook**：`tasks/migration_round1_retrospective.md`（capstone，先读这份）
**完整 SOP**：`tasks/sop_campus_migration.md`（§9 = 产品化一键流程）
**架构/路线**：`tasks/plan_migration_toolkit.md`
**字段映射全集**：`tasks/plan_data_migration.md`

## 目录结构

| 路径 | 作用 |
|---|---|
| `lib/etl.ts` | ETL 框架：dry-run/idmap/RLS 门禁/pg_dump/`--dept`/`--skip-backup` |
| `campus-config.ts` | ★ 校区配置单一源——换校区先在此加一条 |
| `migrate-campus.ts` | ★ 编排器——一键全链，`--list` 预览 / `--apply` 执行 / `--from` 断点续跑 |
| `p3_tenant_isolation.ts` | 加盟多租户跨租户隔离验证（恒回滚，零残留） |
| `migrate-all.ts` | 顶层「一键全迁」——按 config 依赖序遍历多校区，spawn `migrate-campus`（自动含 08 教务层）+ 主链后收口总部 `02h_hq_staff` + 借读 sweep |
| `02h_hq_staff.ts` | **总部(dept=100)员工收口**——org 根/非校区/零业务引用，不在 per-dept DAG；`migrate-all` 主链后自动跑（仅在职，挂全部 HQ 直营校区，幂等自愈）。取代一次性 `02e_emit_hq_admins_sql.ts`。 |
| `01_org_campus.ts` … `06m_class_hours.ts` | 基础层 10 个写库阶段（组织/用户/学生/营销/订单/支付/课时，全部 `--dept=N` 参数化） |
| `08a_classes.ts` … `08f_backfill_period_classid.ts` | **教务层 6 阶段（Phase 8）**：班级/班级学生/班级教师/排课/考勤 + 回填 `OrderItemPeriod.classId` |
| `../verify-migrate-phase8.ts` | 教务层通用验证（`--dept=N [--prod]`，期望值用迁移自身 idmap 精确预测可迁集合） |
| `03b_build_school_alias.ts` / `06b_build_course_merge.ts` | B 类业务数据 build 工具（按校区一次性人工准备） |
| `06d_archive_legacy_skus.ts` / `06j_cleanup_legacy_courses.ts` | 产品目录一次性运维 |
| `_explore/` | 一次性探查脚本（结论已沉淀进 `tasks/*.md`，仅留追溯） |
| `_deprecated/` | 旧 `utils.ts` 框架废稿 + `run-all.sh`（被 `lib/etl` + 编排器取代，勿用） |

## 写库阶段 DAG（依赖顺序，不可乱）

```
01_org_campus ─┬─ 02_users ──┐
               ├─ 03_students ─┼─ 04_marketing ─┐
               │               └─ 05_referrals  │
               ├─ 06c_classrooms                │
06_products ───┴────────────────────────────────┴─ 05_orders ─┬─ 06_payments
                                                               └─ 06m_class_hours
   ── 教务层（Phase 8，接基础层之后）──
08a_classes ─┬─ 08b_class_students        08d_schedules ─ 08e_attendances
（依赖 02/06_products/06c）├─ 08c_class_teachers   （依赖 08a/02/06c/01）
08f_backfill_period_classid（依赖 08a/03_students/06_products/05_orders）
```
> 教务层细节见 `tasks/plan_p8_teaching.md`。班级/排课/考勤受 RLS（须 organizationId + assertVisibleInTx）；
> 班级学生/教师经 classId 间接隔离。`08f` 反向回填订单期↔班级并同步历史 `consumedHours`（防资损）。
>
> **总部 dept=100（org 根，非校区）**：员工零业务引用，不在上图 per-dept DAG —— 由 `migrate-all` 主链全部
> 校区跑完后用 `02h_hq_staff` 统一收口（依赖全部 HQ 直营校区已建，挂全部直营校区）。单独跑：
> `npx tsx scripts/migrate-legacy/02h_hq_staff.ts --apply [--prod]`。详见 lessons #301。

## 快速开始

```bash
# 看执行计划（不触库）
npx tsx scripts/migrate-legacy/migrate-campus.ts --dept=122 --list

# dev 全链 apply（apply 链逐阶段自喂 idmap；全新校区用 apply 验证，dry-run 仅验根阶段）
npx tsx scripts/migrate-legacy/migrate-campus.ts --dept=122 --apply

# 加盟校区验隔离
npx tsx scripts/migrate-legacy/p3_tenant_isolation.ts --dept=122

# prod（先开隧道 + 设 PROD_DIRECT_URL）——首阶段自动 pg_dump
npx tsx scripts/migrate-legacy/migrate-campus.ts --dept=122 --prod --apply
```

## 铁律

- 🔒 旧库严格只读（阿里云 RDS 镜像，禁 INSERT/UPDATE/DELETE/DDL）。
- 🔒 prod 写操作前必有 pg_dump（编排器首阶段自动）；prod 凭证勿写 shell history。
- 🔒 **08a-08f 已上线防误重跑守卫**：教务层幂等仅在「首次迁移、无运营数据」时安全——08a-08d 的 upsert 会 **update 覆盖**已迁行字段（回退上线后改名/改状态/改时间/调整学员·教师），08e 先删后插（删上线后新点的名），08f reset（冲掉选班·改班·消耗）。**且 08a-08d 排在 08e/08f 之前先动手**，故守卫必须覆盖**全部 6 个阶段**：每阶段在写库前检查「目标已有本阶段数据」，有则**拒绝执行**（链在 08a 即 fail-fast，零写入）。确需重迁须显式 `--force-rerun`（编排器 migrate-campus/migrate-all 同名透传给全部 08 阶段）。首次迁移初始为 0、不触发。详见 lessons #266。
- ✅ **班级/排课/考勤已迁（Phase 8，2026-06-08~09 全 15 校区 prod 上线）**——推翻早期「无法迁移」结论（旧库班级关联键 100% 齐全，新 `ClassStudent` 不需订单桥接键）。课时余额仍由 06m 迁入作期初；`08f` 在其上回填班级关联 + 历史消耗。
