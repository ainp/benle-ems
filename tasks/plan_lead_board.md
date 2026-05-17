# 销售线索看板规划：未跟进 + 今日新增

> 日期：2026-05-16  状态：**规划中，待用户确认**
> 范围：PC + 微信小程序 双端
> 用户已答 4 题：痛点全选 / 状态机+SLA / 完整跟进闭环 / 纯规则引擎

---

## 一、业界做法摘要（指导设计）

1. **5 分钟黄金法则**（MIT 研究，15000 lead 样本）：5 分钟内首次响应，转化率提升 9 倍，合格率 21 倍
2. **SLA 是基础设施，不是可选项**：首次响应 SLA + 持续跟进 SLA + Slack/推送告警
3. **30 天无响应自动 disqualify / 回公海**：B2B 联系人数据每年衰变 30%
4. **时间戳所有状态变更**：手工更新 = 数据死亡，必须冗余 `lastFollowUpAt` / `firstTouchedAt`
5. **国内 CRM 共识**（销售易/纷享销客）：公海池 + 超时回收 + 抢单
6. **HubSpot/Pipedrive 工作台 widget 实践**：销售首屏永远是 "Today's New Leads" + "Idle Deals"

**与我们当前现状的 gap**：
- ✅ 已有：`Lead.followUpProgress` 状态机、`FollowUp.noticeTime` 提醒、`Lead.salesUserId` 负责人
- ❌ 缺 1：`Lead.lastFollowUpAt`、`Lead.firstTouchedAt` 冗余字段（性能 + 排序硬需）
- ❌ 缺 2：未跟进/今日新增 看板 API
- ❌ 缺 3：PC `/marketing` 加 filter chip
- ❌ 缺 4：小程序销售工作台 KPI 接通 + 列表页 + 跟进闭环

---

## 二、本期需求边界（用户确认后的口径）

### 2.1 "未跟进线索" 双重口径（状态机 + SLA 结合）
判定一条 lead 进入"未跟进"列表的条件（OR 关系，命中任意一条）：

| 类型 | 判定 | SLA 默认值 |
|------|------|-----------|
| A. **新 lead 超 SLA 未首触** | `firstTouchedAt IS NULL AND createdAt < now - SLA_FIRST_TOUCH` | 24 小时 |
| B. **跟进中超 SLA 未续触** | `followUpProgress IN (1,2,3,4) AND lastFollowUpAt < now - SLA_FOLLOW_UP` | 7 天 |
| C. **状态显式标记为待跟进** | `followUpProgress = 0` | — |

**排除项**：`followUpProgress IN (5,6,7)`（已成交/无效/流失）一律不进列表。

### 2.2 "今日新增 Lead" 口径
- `Lead.createdAt >= today 00:00 (Asia/Shanghai)`
- 销售视角：`salesUserId = self`
- 校管/超管视角：当前校区全部

### 2.3 数据权限（沿用 RBAC 现状）
- `sales` 角色：行级过滤 `salesUserId = self`（**不引入公海池/抢单**）
- `campus_admin / super_admin / receptionist`：校区或全局可见
- `teacher / finance`：不展示销售看板

> ⚠️ "抢单/公海池" 是大改动（需新 schema + 转移记录 + 权限新维度），本期**不做**。

---

## 三、技术方案

### 3.1 数据库（最小迁移）
新建 migration `20260516_xxx_add_lead_followup_timestamps`：
```sql
ALTER TABLE leads
  ADD COLUMN IF NOT EXISTS first_touched_at TIMESTAMP NULL,
  ADD COLUMN IF NOT EXISTS last_follow_up_at TIMESTAMP NULL;

CREATE INDEX IF NOT EXISTS idx_leads_last_followup
  ON leads (campus_id, sales_user_id, last_follow_up_at);
CREATE INDEX IF NOT EXISTS idx_leads_created_sales
  ON leads (campus_id, sales_user_id, created_at);
```

**回填 SQL**（一次性脚本，admin 接口触发）：
```sql
UPDATE leads l SET
  first_touched_at = sub.first_at,
  last_follow_up_at = sub.last_at
FROM (
  SELECT lead_id, MIN(created_at) AS first_at, MAX(created_at) AS last_at
  FROM follow_ups WHERE deleted_at IS NULL GROUP BY lead_id
) sub
WHERE l.id = sub.lead_id;
```

`follow-up.service.ts:createFollowUp` 内补一句同步：
- 若 `lead.firstTouchedAt IS NULL` → 写入当前时间
- `lastFollowUpAt = now()` 总是覆盖

### 3.2 服务层（新增 1 个 service）
新建 `src/services/lead-board.service.ts`：
```typescript
export interface LeadBoardCounts {
  unfollowedTotal: number;
  unfollowedByType: {
    overdueFirstTouch: number;    // 口径 A
    overdueFollowUp: number;      // 口径 B
    explicitUntouched: number;    // 口径 C
  };
  newLeadsToday: number;
}

export async function getLeadBoardCounts(ctx)
export async function getUnfollowedLeads(ctx, { type, page, pageSize })
export async function getNewLeadsToday(ctx, { page, pageSize })
```

### 3.3 API 路由
| 路由 | 用途 | 权限 |
|------|------|------|
| `GET /api/leads/board/counts` | 看板 KPI 数字 | `marketing:read` |
| `GET /api/leads/unfollowed?type=A/B/C/all` | 未跟进列表 | `marketing:read` |
| `GET /api/leads/today` | 今日新增列表 | `marketing:read` |
| `GET /api/wechat/mini/leads/board/counts` | 小程序看板 KPI | `withMiniAuth` 行级 |
| `GET /api/wechat/mini/leads/unfollowed` | 小程序未跟进列表 | 同上 |
| `GET /api/wechat/mini/leads/today` | 小程序今日新增 | 同上 |
| `POST /api/wechat/mini/follow-ups` | 小程序快速记录跟进 | 同上 |

### 3.4 PC 端 UI（最小侵入，沿用 `/marketing`）
- 列表页搜索栏左侧加 4 个 filter chip：`全部 / 未跟进(X) / 今日新增(Y) / 我跟进的`
- chip 点击 → URL 同步 `?filter=unfollowed&type=A`
- 表格新增 `lastFollowUpAt` 列（"上次跟进"），未跟进天数 > SLA 显示红色徽标"已 N 天"
- 行内快捷按钮 `+ 跟进` → 直接弹出沟通记录创建表单

### 3.5 小程序端 UI
**改造点 1**：`sales-view.tsx` 2 张 KPI 卡接通真实数据

**新建 4 个页面**：
1. `pages/leads/unfollowed.tsx` — 未跟进列表（segmented 4 类切换）
2. `pages/leads/today.tsx` — 今日新增列表
3. `pages/leads/detail.tsx` — 线索详情（学生信息 + 跟进时间线 + sticky 底部"打电话/发微信/记录跟进"）
4. `pages/leads/follow-up.tsx` — 跟进表单

**改造点 2**：`mini-workbench.service.ts` sales 视角 `badge = unfollowedTotal`，tab 红点

---

## 四、不做（保持简单）

- ❌ 公海池/抢单（下期讨论）
- ❌ AI 跟进话术/lead 评分（用户已选纯规则引擎）
- ❌ PC push 通知（小程序仅 tab badge，不发模板消息）
- ❌ 可配置 SLA 阈值（本期硬编码 24h / 7d）
- ❌ 新建独立 dashboard 页（复用 `/marketing` 加 filter）

---

## 五、风险与缓解

| 风险 | 缓解 |
|------|------|
| `lastFollowUpAt` 回填遗漏历史数据 | admin 一次性回填 API + 验证脚本 |
| 销售并发"快速跟进"竞态 | `createFollowUp` 已在 transaction 内 |
| 小程序新页面 4 个 → 工期膨胀 | 阶段化交付，详情/表单可放下期 |
| `followUpProgress=0` 语义模糊 | 用 `firstTouchedAt IS NULL` 判定更准 |

---

## 六、工程量与阶段拆分

### 阶段 1（必交付，1-2 天）
- [ ] migration + 回填脚本 + admin 回填接口
- [ ] `lead-board.service.ts` + 3 个 PC API
- [ ] PC `/marketing` 列表加 4 个 filter chip + `lastFollowUpAt` 列
- [ ] PC 行内 "+ 跟进" 快捷按钮
- [ ] dev 自动化验证脚本 `verify-lead-board-dev.mjs`
- [ ] prod 部署 + Playwright 亲测

### 阶段 2（建议本期一起交，1 天）
- [ ] 3 个 mini API + sales-view KPI 接通
- [ ] mini `pages/leads/unfollowed` + `today` 列表页
- [ ] mini-workbench sales badge 接通

### 阶段 3（评估后决定本期是否做）
- [ ] mini 跟进表单 + 详情页（"完整跟进闭环"）
- [ ] 配置化 SLA 阈值

---

## 七、待用户确认的 4 个关键决策

详见对话内 AskUserQuestion。
