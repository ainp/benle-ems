# 角色权限矩阵（Role Permission Matrix）

> **单一真理源** — 任何角色权限变更必须先改本文档，再改 `src/lib/permissions.ts`、`src/services/search-query.service.ts:ROLE_SEARCH_SCOPE`、以及相关 verify 脚本。
> 参考 `docs/cron-catalog.md` 模式。

---

## 1. 角色定义（6 角色）

| 代码 | 名称 | 数据范围 | 业务描述 |
|---|---|---|---|
| `super_admin` | 超级管理员 | 全公司 | 跨校区直通，所有读写权限 |
| `campus_admin` | 校区管理员 | **多校区**（`UserCampus[]`）| 自己管的多个校区，含系统设置 |
| `finance` | 财务 | **多校区**（`UserCampus[]`）| 自己管的多个校区，财务/对账/退款 |
| `receptionist` | 接待/秘书 | **多校区**（`UserCampus[]`，通常单校区）| **campus_admin 的秘书**，代行其操作职责，**仅缺系统设置（settings）** |
| `sales` | 销售 | 多校区 + 行级（仅看自己名下线索/订单） | 自己名下的线索、订单、报名 |
| `teacher` | 教师 | 多校区 + 行级（仅看自己任教班级/学生） | 自己任教的班级和班内学生 |

### 数据范围抽象（`src/lib/data-scope.ts`）
- `all` — 跨全部校区（仅 super_admin）
- `campus` — 多校区按 `ctx.campusIds` 并集（campus_admin / finance / receptionist）
- `sales` — 多校区 + 行级 `salesUserId = ctx.userId`
- `teacher` — 多校区 + 行级 `ClassTeacher.userId = ctx.userId`

### 多校区机制
- 数据模型：`UserCampus` 关联表（`@@unique([userId, campusId])`）
- AuthContext：`ctx.campusIds: string[]` 自动从 `UserCampus` 聚合
- 越权守卫：`validateCampusAccess(ctx, campusId)` / `resolveCampusFilter(ctx, requested)` / `resolveCampusFilterMulti(ctx, requested)`

---

## 2. RBAC 模块权限表（对齐 `src/lib/permissions.ts`）

| 权限码 | super_admin | campus_admin | finance | sales | teacher | receptionist |
|---|:---:|:---:|:---:|:---:|:---:|:---:|
| `marketing:read` | ✓ | ✓ | ✗ | ✓ | ✗ | ✓ |
| `marketing:write` | ✓ | ✓ | ✗ | ✓ | ✗ | ✓ |
| `students:read` | ✓ | ✓ | ✗ | ✓ | ✓ | ✓ |
| `students:write` | ✓ | ✓ | ✗ | ✓ | ✗ | ✓ |
| `products:read` | ✓ | ✓ | ✗ | ✓ | ✓ | ✓ |
| `products:write` | ✓ | ✓ | ✗ | ✗ | ✗ | ✓ |
| `orders:read` | ✓ | ✓ | ✓ | ✓ | ✗ | ✓ |
| `orders:write` | ✓ | ✓ | ✗ | ✓ | ✗ | ✓ |
| `finance:read` | ✓ | ✓ | ✓ | ✗ | ✗ | ✓ |
| `finance:write` | ✓ | ✗ | ✓ | ✗ | ✗ | ✗ |
| `classes:read` | ✓ | ✓ | ✗ | ✗ | ✓ | ✓ |
| `classes:write` | ✓ | ✓ | ✗ | ✗ | ✓ | ✓ |
| `class-hours:read` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `class-hours:write` | ✓ | ✓ | ✗ | ✗ | ✗ | ✓ |
| `promotions:read` | ✓ | ✓ | ✓ | ✓ | ✗ | ✓ |
| `promotions:write` | ✓ | ✓ | ✗ | ✗ | ✗ | ✓ |
| `agreements:read` | ✓ | ✓ | ✓ | ✓ | ✗ | ✓ |
| `agreements:write` | ✓ | ✓ | ✗ | ✓ | ✗ | ✓ |
| `reports:read` (老) | ✓ | ✓ | ✗ | ✗ | ✗ | ✓ |
| `reports.finance:read` | ✓ | ✓ | ✓ | ✗ | ✗ | ✗ |
| `reports.sales:read` | ✓ | ✓ | ✗ | ✓ | ✗ | ✗ |
| `reports.teaching:read` | ✓ | ✓ | ✗ | ✗ | ✓ | ✗ |
| `reports.exec:read` | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ |
| `reports.export:write` | ✓ | ✓ | ✓ | ✗ | ✗ | ✗ |
| `settings:read` | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ |
| `settings:write` | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ |
| `schoolin:read` | ✓ | ✓ | ✗ | ✓ | ✗ | ✗ |

**关键设计原则**：
- **receptionist 秘书化**：除 `settings`、`finance:write`、`reports.*`（细分）、`schoolin` 4 类外，几乎完全等同 campus_admin
- **finance:write**：只有 super_admin + finance 能审凭证/审退款（campus_admin 不能审，避免内部串通）
- **products:write**：campus_admin + receptionist 可改商品（一线运营需要），sales/teacher 只读
- **agreements:write**：sales 可生成合同（报名场景），receptionist 协助操作

---

## 3. 全局搜索可见性矩阵 v4

> 实现位置：`src/services/search-query.service.ts:ROLE_SEARCH_SCOPE`
> 变更原则：搜索权限 **不得宽于** 同实体的 `xxx:read` 业务权限。改 RBAC 时本表必须同步。

| 角色 | 校区维度 | 学生 | 线索 | 订单 | 班级 | 合同 | 员工 | 退款 | 政策 | SKU | 对账 | 行级附加 |
|---|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|---|
| super_admin | 全部 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| campus_admin | `IN (campusIds)` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| finance | `IN (campusIds)` | ✗ | ✗ | ✓ | ✗ | ✓ | ✗ | ✓ | ✓ | ✗ | ✓ | — |
| receptionist | `IN (campusIds)` | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ | ✓ | ✓ | ✓ | ✓ | **= campus_admin − users**（秘书）|
| sales | `IN (campusIds)` | ✓ | ✓(自己) | ✓ | ✗ | ✓ | ✗ | ✗ | ✓ | ✓ | ✗ | 线索仅 `salesUserId = ctx.userId` |
| teacher | `IN (campusIds)` | ✓(限本班) | ✗ | ✗ | ✓(限本班) | ✗ | ✗ | ✗ | ✗ | ✓ | ✗ | 学生 ClassStudent / 班级 ClassTeacher |

### 行级过滤实现说明
- **sales 线索**：`leads` 索引 doc 携带 `salesUserId` 字段，filter 拼 `salesUserId = "<userId>"`
- **teacher 学生**：`students` 索引 doc 携带 `classStudentTeacherIds: string[]`（数组，命中此学生所有任教教师 userId），filter 拼 `classStudentTeacherIds = "<userId>"`
- **teacher 班级**：`classes` 索引 doc 携带 `teacherUserIds: string[]`，filter 拼 `teacherUserIds = "<userId>"`

### 守卫规则
1. **非 super_admin 且 `ctx.campusIds.length === 0`** → 返回空（避免误展示）
2. **API 入口校区切换**：`?campusId=xxx` 必须通过 `validateCampusAccess(ctx, campusId)` 才能 override 并集
3. **跨实体类型权限**：未授权的实体类型直接返回 EMPTY_HITS（前端按返回字段是否存在分组渲染）

---

## 4. 权限变更流程（铁律）

任何角色 × 模块 × 操作的权限变更，必须**按顺序**完成以下 4 步：

1. **改本文档**（`docs/role-permission-matrix.md`）— 更新对应权限表 + 在文末「变更日志」加一条
2. **改 `src/lib/permissions.ts`** `PERMISSIONS` 表
3. **改 `src/services/search-query.service.ts`** `ROLE_SEARCH_SCOPE`（如果影响搜索可见性）
4. **改 verify 脚本**（`scripts/verify-search-incremental-dev.mjs` / `scripts/verify-role-matrix-dev.mjs`）

未完成上述 4 步的 PR 不得合并。建议 PR 模板加 checklist。

> ⚠️ 同步检查：本文档与 `permissions.ts` 不一致是 P0 — 后续考虑加 `scripts/check-permission-matrix-sync.mjs` 走 `prebuild`（铁律 20 同款机制）。

---

## 5. 校区相关 helper（`src/lib/campus-scope.ts`）

| Helper | 用途 | 返回 |
|---|---|---|
| `resolveCampusFilter(ctx, requested)` | 列表 API 单校区过滤（fallback `campusIds[0]`） | `string \| undefined` |
| `resolveCampusFilterMulti(ctx, requested)` | **搜索/聚合用多校区并集**（M1 新增） | `string[]`（空数组=不过滤） |
| `validateCampusAccess(ctx, campusId)` | 详情 API 越权守卫 | `boolean` |
| `canAccessCampus(ctx, entityCampusId)` | 实体行级守卫 | `boolean` |

---

## 6. 变更日志

| 日期 | 变更 | PR/Commit |
|---|---|---|
| 2026-05-19 | 初版文档落地，含 v4 搜索矩阵 + receptionist 秘书化 + 多校区并集 | (此次 commit) |
| 2026-05-19 | M2：扩展搜索至 6 类索引（+classes/agreements/users），落地 teacher 行级（students.teacherUserIds / classes.teacherUserIds 双字段）+ sales 合同行级（agreements.salesUserId），dev 22/22 验证通过 | (此次 commit) |
| 2026-05-19 | M3：扩展搜索至 10 类索引（+refunds/discount_policies/course_skus/reconciliations）。退款 11 路径 hook + 政策/SKU 增删改 hook + offline payment 4 路径 hook + reconciliation 索引仅含 payMethod=offline。policies/skus 索引无 campusId（全公司共享/商品库全局），其他按 campus IN 并集。dev 21/21 验证通过 | (此次 commit) |
| 2026-05-19 | M4：Cmd+K 命令面板 UI 改造。GlobalSearch 改为触发按钮（带 ⌘K/Ctrl+K 提示），新 `CommandPalette` 基于 cmdk + shadcn Dialog 实现 10 类分组结果、键盘 ↑↓/Enter/Esc 导航、全局快捷键唤起。dev 13/13 验证通过 | (此次 commit) |
| 2026-05-19 | M5：搜索历史 (localStorage `ems_search_history_v1` 5 条上限 + 去重 + × 删/清空) + `SearchAuditLog` 表落库（userId/role/q/hitCount/queryDurationMs/ip/userAgent + 3 索引）+ M1-M5 整体 ssh-deploy 到 prod + POST /api/admin/search/init 重建 10 索引。dev 31/31 + prod 15/15 验证通过。lessons #174-#177 沉淀 | (此次 commit) |
| 2026-05-20 | M6：合规审查补漏。**M6-A** 合同 service 加 ctx 守卫（AgreementScope: campusIds + sellerId + isSuperAdmin），堵 P0 sales 越权创建/签他人合同；route 层 buildAgreementScope helper。**M6-B** home-summary 多校区聚合（resolveCampusFilter 单值 fallback `campusIds[0]` → resolveCampusFilterMulti 数组并集）+ 6 collector 全部改 campusIds 数组 + raw SQL `IN (...)`；缓存 key 同步用排序后 campusIds 数组。**M6-C** P0 越权守卫补漏 6 个 list route：leads/coupons/classrooms/promotion-codes/campus-qr-codes/students 全部接 `resolveCampusFilter(ctx, ...)`，越权直返 403。M6-A 13/13 + M6-B 15/15 + M6-C 13/13 = **41/41 dev 全绿**。data-scope.ts 注释补充 receptionist 走 campus scope 与 sellerId 字段说明 | (此次 commit) |

