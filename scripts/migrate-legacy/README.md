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
| `01_org_campus.ts` … `06m_class_hours.ts` | 10 个写库阶段（全部 `--dept=N` 参数化） |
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
```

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
- 🔒 班级/排课/考勤不迁（投产后校管在新系统重建）；课时余额由 06m 迁入作期初。
