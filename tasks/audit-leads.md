# 销售线索（Leads）模块代码审查报告

> 审查时间：2026-05-16  
> 审查范围：commit `1876034` 引入的「未跟进 + 今日新增 + 双端跟进闭环」全栈，含 PC `/marketing` + 小程序 sales-view 与 leads 页面 + 全部 service / API / schema  
> 审查方式：只读分析，对照 lessons.md #62/#127/#138/#141/#154/#155 等历史反模式  
> **本报告 0 行代码修改，所有 fix 待用户勾选后再实施**

---

## 严重度图例

| 级别 | 含义 | 建议响应 |
|---|---|---|
| 🔴 **P0** | 行级过滤被绕过 / 跨销售泄露敏感字段 / 数据可被破坏 | 立即修，与发版同优先级 |
| 🟠 **P1** | 业务流程被绕过 / 双端不一致 / 数据归属错乱 | 本周修，搭顺风车带入下个发版 |
| 🟡 **P2** | UX 漏洞 / 数据完整性弱 / 守卫不全但当前无可见 attacker | 记账，下次重构带 |
| 🟢 **P3** | 优化项 / 文案 / 非 bug | 见缝插针修，不修也行 |

---

## 🔴 P0（4 条）

### P0-1：PC `/api/follow-ups` POST 完全无 sales 行级守卫

- **文件**：`src/app/api/follow-ups/route.ts:36-51`
- **现状**：`handlePost(request, _ctx)` 用下划线忽略 ctx，直接 `createFollowUp(parsed.data)`，不校验 leadId 是否归本人，不传 createdById
- **对比**：Mini 端 `src/app/api/wechat/mini/follow-ups/route.ts:33-42` 有完整 `getMiniSalesScope` + `prisma.lead.findUnique` 校验
- **复现路径**：
  1. sales A 登录 PC，打开 dev tool console
  2. 任取一个 sales B 的 leadId（可从 URL 复制 / 列表泄露）
  3. `fetch('/api/follow-ups', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({ studentId:'<B的studentId>', leadId:'<B的leadId>', campusId:'<同校区>', contactType:1, detail:'恶意污染' }) })`
  4. 返回 200，B 的 lead 被写入跟进记录
- **影响**：
  1. 污染他人 lead.firstTouchedAt（首触时间被抢标 → A 类「超时未首触」KPI 错误清零）
  2. 污染他人 lead.lastFollowUpAt + intention + followUpProgress（service.ts:34-41 直接覆盖）
  3. createdById 未传 → 跟进记录无创建人审计字段
- **是 bug 的判据**：与 Mini 端规则不对称；lessons #154 明确「跨行级过滤的 service 隔离原则」要求行级过滤在 service 入口或 API 入口都得有
- **建议方案**：
  - PC route 复用 Mini 同套校验：`getDataScope(ctx)==="sales"` 时查 `lead.salesUserId === ctx.userId`，否 403
  - 顺手把 ctx.userId 传给 createFollowUp 的 createdById（service 早已支持，但 PC route 漏了）
- **是否动手**：☐ 待你勾选

---

### P0-2：PC `/api/leads/[id]` GET 完全无 sales 行级守卫

- **文件**：`src/app/api/leads/[id]/route.ts:9-20`
- **现状**：handleGet 拿到 id 直接 `getLeadById(id)` 返回完整详情（含手机号、salesUser、followUps[20]、visits[20]、referrals）
- **对比**：Mini 端 `mini/leads/[id]/route.ts:33-36` 明确 `if (salesScope && lead.salesUserId !== salesScope) return forbidden`
- **复现路径**：
  1. sales A 拿到任意 leadId（可通过分享 URL、看板筛选无意泄露）
  2. 浏览器直接访问 `/marketing/<他人的leadId>` → 前端 `[id]/page.tsx:61` 调 GET → 返回成功
  3. UI 渲染整个详情卡片（含 student.mobile、销售姓名、20 条跟进记录）
- **影响**：
  - 跨销售可见他人客户手机号 + 完整跟进时间线
  - 直接违反 RBAC 矩阵 #62「sales 只看自己名下学生/线索」
- **建议方案**：route handleGet 加 `if (ctx.roles.includes("sales") && !ctx.isSuperAdmin) { 校验 existing.salesUserId === ctx.userId 否 403 }`，逻辑对齐 Mini
- **是否动手**：☐ 待你勾选

---

### P0-3：PC `/api/leads/[id]` DELETE 完全无任何所有权校验

- **文件**：`src/app/api/leads/[id]/route.ts:50-60`
- **现状**：handleDelete 接到任意 id 直接 `deleteLead(id)`（软删），无任何 sales 校验，连 PUT 那种"是否本人 lead"都没做
- **复现路径**：
  1. sales A 拿到他人 leadId
  2. `fetch('/api/leads/<他人id>', { method:'DELETE' })` → 200
  3. 他人 lead.deletedAt 被设值，立即从所有看板消失
- **影响**：销售之间互相恶意删客户线索；管理员创建的线索也能被销售删；虽是软删但 prod 业务方无察觉
- **建议方案**：复用 PUT 同款守卫（30+ 行已写好的 sales 校验），三个 handler 抽个共用 helper
- **是否动手**：☐ 待你勾选

---

### P0-4：PC `/api/leads/[id]` PUT 允许 sales 把 salesUserId 改成任意值（恶意转单）

- **文件**：`src/app/api/leads/[id]/route.ts:33-39` + `src/services/lead.service.ts:164` + `src/schemas/lead.ts:21,29`
- **现状**：
  - schemas/lead.ts:21 `salesUserId: z.string().min(1)` 允许任意 userId
  - updateLeadSchema 用 `createLeadSchema.partial()`，意味着 salesUserId 是可选可改
  - PUT route 只校验"sales 是不是本人 lead"（line 34-38），通过后 service 把 body 里所有字段照单全收
  - 前端 `lead-form-fields.tsx:120` 把 sales 用的 `<Select disabled={isSales}>` —— **仅前端禁用，后端无对应校验**
- **复现路径**：
  1. sales A 编辑自己的 lead（合法）
  2. dev tool 把 form 里 disabled 属性删了，下拉选 sales B
  3. 或直接 PATCH `/api/leads/<本人id>` body 带 `salesUserId:"<B的id>"`
  4. lead 立刻转给 B，A 失去可见性 → 业务侧无人审批的"转单"
- **影响**：销售可绕过任何 PIP/审批/交接流程把客户转给同事或离职账号
- **建议方案**：service 层禁止 sales 修改 salesUserId（白名单字段法）；或 route 层在角色=sales 时 strip `body.salesUserId`
- **是否动手**：☐ 待你勾选

---

## 🟠 P1（5 条）

### P1-5：PC `/api/follow-ups` GET 把 sales 视野压成 createdById=self，看不到团队为自己 lead 留的跟进

- **文件**：`src/app/api/follow-ups/route.ts:14-26`
- **现状**：`createdById = scope==="sales" ? ctx.userId : undefined` —— sales 只看「自己创建的」跟进
- **业务场景**：sales A 出差时，campus_admin 帮 A 给客户打了电话留了跟进记录 → sales A 在自己列表里看不到这条跟进，回来后误以为客户没人理 → 重复打扰
- **判据**：行为不一致 —— sales A 能看到自己 lead 详情上**所有人**写的跟进时间线（`getLeadById` returns followUps），但 `/api/follow-ups` 列表却过滤掉了
- **建议方案**：sales 过滤改为 `lead.salesUserId=ctx.userId` 而非 `createdById=ctx.userId`，对齐"看自己 lead 上发生的所有跟进"语义
- **是否动手**：☐ 待你勾选（也可能你认为目前语义就是要的"我做的跟进列表"，标"非 bug"）

---

### P1-6：小程序 sales-view KPI 卡片仅看第一个校区，与 tabBar badge 跨校区聚合不一致

- **文件**：
  - `ems-mini/src/pages/workbench/sales-view.tsx:27-30`（请求不传 campusId）
  - `src/app/api/wechat/mini/leads/board/counts/route.ts:21`（兜底 `ctx.campusIds[0]`）
  - `src/services/mini-workbench.service.ts:131-138`（badge 跨绑定校区 Promise.all + reduce）
- **现状**：sales 绑定 2+ 校区时：
  - 顶部 tabBar badge：跨校区求和（合规，遵循 lessons #154 跨校聚合）
  - sales-view 进入后 KPI 卡片：只取 `ctx.campusIds[0]`（只看第一个校区）
- **复现路径**：测试账号绑定 2 个校区 + 各校区有未跟进 lead → tabBar 显示 5，进入工作台显示 3
- **影响**：销售困惑「badge 怎么和卡片对不上」，未来跨校区 sales 上线后必然吐槽
- **建议方案**：
  - 方案 A（一致）：counts/route.ts 增加「不传 campusId 走全部绑定校区聚合」分支
  - 方案 B（强收）：sales-view 加校区切换器，让用户主动选；badge 也按当前校区切换
  - **推荐 A**，符合现有 badge 行为，无需 UI 改动
- **是否动手**：☐ 待你勾选

---

### P1-7：小程序 follow-up.tsx 提交不传 campusId，让 mini route 兜底 `ctx.campusIds[0]`，可能与 lead.campusId 错位

- **文件**：
  - `ems-mini/src/pages/leads/follow-up.tsx:53-66`（body 不带 campusId）
  - `src/app/api/wechat/mini/follow-ups/route.ts:26`（兜底 `body.campusId = ctx.campusIds[0]`）
- **现状**：跟进表单从 detail 页跳过来时 URL 仅带 leadId/studentId/studentName，没带 campusId。提交时也没带 → mini route 默认取 ctx.campusIds[0]
- **场景**：sales A 绑定校区 [X,Y]，正在跟进的 lead 属于校区 Y，但 ctx.campusIds[0]=X → followUp.campusId 写成 X，与 lead.campusId=Y 错位
- **影响**：
  - 校区 X 的报表多算一条跟进，校区 Y 少算一条
  - 跟进记录归属错乱（lead.campusId=Y 但 followUp.campusId=X）
  - 财务/校管按校区做工作量统计时口径破裂
- **建议方案**：
  - follow-up.tsx URL 拼参带上 `leadCampusId`，submit 时传给 body
  - 或者 mini route 强制 `body.campusId = lead.campusId`（service 内查 lead 后覆盖），更稳但多一次查询
- **是否动手**：☐ 待你勾选

---

### P1-8：createFollowUp service 不校验 leadId / studentId / campusId 三角一致性

- **文件**：`src/services/follow-up.service.ts:8-44`
- **现状**：可以传 leadId=A（属于 student X）+ studentId=Y（与 A 无关）+ campusId=Z（与 X/Y 都不同），service 全盘接受写入
- **复现**：理论可行，但需要客户端构造（PC 表单一般不会出错；Mini 表单同 P1-7 会出错）
- **影响**：跟进时间线挂在错的 student 或错的 campus 下；联合 P1-7 后这是必然发生
- **建议方案**：service 入口加一次 `prisma.lead.findUnique` + 三角校验：`lead.studentId===input.studentId && lead.campusId===input.campusId` 否抛错
- **是否动手**：☐ 待你勾选

---

### P1-9：Lead 终态（5/6/7：已成交 / 无效 / 流失）可被随意改回 0-4，无状态机守卫

- **文件**：
  - `src/services/lead.service.ts:161`（直接 `followUpProgress` 透传）
  - `src/schemas/lead.ts:35` `followUpProgress: z.number().int().optional()` 无范围限制
- **现状**：lead.progress=5（已成交，意味着已转单）的可以被改回 progress=0（未跟进）。即使订单存在也不会反向修正
- **影响**：
  - 看板把已成交 lead 重新算成"未跟进" → KPI 失真
  - "已成交"统计与"订单数"对不上
  - 同 lessons #127-137 死锁系列教训 —— 状态机缺出口守卫
- **建议方案**：
  - service 加 guard：当前 progress ∈ {5,6,7} 时拒绝改回 0-4（除非 super_admin 显式带 `force=true` flag）
  - 或者拆出"重新激活"独立接口，需管理员审批
- **是否动手**：☐ 待你勾选

---

## 🟡 P2（5 条）

### P2-10：lead-form-fields.tsx 前端 `disabled={isSales}` 是"安全感"不是"安全"

- **文件**：`src/app/(dashboard)/marketing/lead-form-fields.tsx:120`
- **现状**：sales 创建/编辑时 salesUserId 字段在前端被 disable，但后端无对应校验。任意人删 disable 属性即可绕过
- **关联**：P0-4 已覆盖此问题的后端层；前端 disabled 本身可以保留作为 UX 提示，但**不能当作权限边界**
- **建议方案**：后端修了之后保留 disabled 当 UX 提示就好；本条作为依赖 P0-4 的提醒
- **是否动手**：☐ 与 P0-4 同步修

---

### P2-11：updateLead 不限制 progress 终态（参考 P1-9 升级版）

- **文件**：与 P1-9 同
- **延伸**：除了"5/6/7 改回"，还应该禁止 progress 直接跳到 5（"已成交"应该由订单成单触发反向更新，而非 UI 点选）
- **建议**：把"5=已成交"从 PROGRESS_OPTIONS 移除（PC `marketing/page.tsx:32` + Mini `follow-up.tsx:25`），改由 order 成单时自动同步
- **是否动手**：☐ 待你勾选（业务确认后才好动）

---

### P2-12：小程序 detail.tsx 直接显示 channel 英文 code（"natural" 而非 "自然到访"）

- **文件**：`ems-mini/src/pages/leads/detail.tsx:138`
- **现状**：`<Text>{lead.channel || "-"}</Text>` 直接渲染 code
- **对比**：PC 用 `getChannelLabel(code)` 翻译
- **影响**：销售看到"natural / online / referral" 不懂；UX 一致性破坏
- **建议方案**：在 `ems-mini/src/utils/leads.ts` 加一份 `CHANNEL_LABELS` 副本（同 PROGRESS_LABELS 模式）+ `getChannelLabel` 辅助
- **是否动手**：☐ 待你勾选

---

### P2-13：order-crud.service.ts 创建订单时不校验 leadId 归属

- **文件**：`src/services/order-crud.service.ts:70`
- **现状**：`leadId: input.leadId` 直接信任客户端传入，不校验 leadId 是否归该 student 或 campus
- **影响**：恶意构造的订单可绑错 lead → 错误的 sellerId 继承（line 55-60 fallback 是从 lead 拿 sales）
- **超出本次审查范围**（属于订单模块），但需记一笔
- **建议方案**：与「订单模块审查」一起做时，加 leadId.studentId === input.studentId 守卫
- **是否动手**：☐ 不在本次销售线索范围内，备忘

---

### P2-14：student.service.createStudent 默认不传 salesUserId → lead.salesUserId=null → sales 视角永远不可见（潜在数据黑洞）

- **文件**：`src/services/student.service.ts:80-89`
- **现状**：始终建 Lead，但 `salesUserId: opts.salesUserId || null` —— 若调用方不显式传，lead 归属为 null
- **追查需求**：所有调用 createStudent 的入口（前台手动添加 / 旧数据导入 / 招生小程序留资）是否都正确传了 salesUserId？
- **关联 lessons #62**：「sales 创建学生时自动建 Lead（salesUserId=当前用户），保证新学生对自己可见」—— 需在创建入口确保
- **建议方案**：再开一个小审查任务专门追入口；现阶段加一个 console.warn 监控生产环境 salesUserId=null 的 lead 创建占比
- **是否动手**：☐ 待你勾选（建议作为延伸审查）

---

## 🟢 P3（4 条，参考/优化非 bug）

### P3-15：lead-board.service `getLeadBoardCounts` 5 次 Promise.all count

- **文件**：`src/services/lead-board.service.ts:121-128`
- **现状**：5 个 prisma.lead.count 并发查询每次刷新看板都跑一次
- **影响**：当前数据量下可接受；prod lead 表 < 5000 行时 < 100ms
- **优化方向**：单条 SQL `COUNT(*) FILTER (WHERE ...)` × 5 一次性聚合
- **建议**：lead 表突破 5w 行后再优化

---

### P3-16：ems-mini utils/leads.ts SLA 常量手抄副本，无防漂移机制

- **文件**：`ems-mini/src/utils/leads.ts:29-30` vs `src/lib/lead-sla.ts:3-4`
- **现状**：注释说"小程序无法直接 import 主仓代码"所以手抄了 24/7
- **建议方案**：
  - 方案 A：build 时 cp `src/lib/lead-sla.ts` → `ems-mini/src/utils/lead-sla.generated.ts`
  - 方案 B：写测试断言两个文件常量必须相等
  - 不修也能跑，但下次改 SLA 时容易漏一边

---

### P3-17：mini detail.tsx 把 forbidden / notFound 两态合并为"线索不存在或无权访问"

- **文件**：`ems-mini/src/pages/leads/detail.tsx:105-113`
- **现状**：前端没区分 403 / 404 的状态码，统一显示"不存在或无权访问"
- **影响**：UX 模糊，但可能是有意为之（不暴露"存在但你看不到"信息）
- **建议**：保持现状，安全角度反而更稳

---

### P3-18：mini-auth.ts:128 `getMiniSalesScope` "纯销售"判定可能漏角色组合

- **文件**：`src/lib/mini-auth.ts:128-133`
- **现状**：`isPureSales = sales && !super_admin && !campus_admin` —— 没排除 `receptionist`/`finance`
- **影响**：sales+receptionist 复合角色被识别为"纯销售"，行级过滤；这可能是设计选择
- **建议**：与业务确认 sales+其它执行层组合时是否要按销售视角；当前不动

---

## ✅ 已确认非 bug（避免误改）

| 看上去可疑 | 实际原因 |
|---|---|
| A∪B∪C 三类条件 OR 是否 count 重复？ | `prisma.lead.count + OR` 走 PG `SELECT COUNT(*) FROM (... WHERE OR ...)`，自带 distinct 去重 ✓ |
| `startOfTodayShanghai()` 看起来手算时区危险 | UTC+8 无 DST，offset 恒定 8*3600*1000，逻辑正确 ✓ |
| `whereOverdueFirstTouch` 用 `notIn EXCLUDED_PROGRESSES` 而 B/C 不用 | A 类需要排除 5/6/7（成交不该算未跟进）；B 类显式 `[1,2,3,4]` 已隐含；C 类 progress=0 不可能 ∈ 5/6/7 ✓ |
| `updateLead` 删后立即再删返回成功？ | `prisma.lead.update` 对 deletedAt 已设的记录仍会成功（idempotent），符合软删语义 ✓ |
| Mini follow-up.tsx 不传 campusId 不是 bug 吗？ | 是 bug，见 P1-7 |
| mini-workbench badge 跨校区聚合是不是错了？ | 不是错了，是正确行为；问题在 sales-view 卡片**没跟着聚合**，见 P1-6 |

---

## 📊 修复优先级建议（拍脑袋排期）

| 顺序 | ID | 工作量 | 验证脚本难度 |
|---|---|---|---|
| 1 | **P0-1** PC follow-ups POST 行级守卫 | 0.5h | 易（复用 mini route 模式 + 写 verify-leads-follow-up-auth-dev.mjs） |
| 2 | **P0-2** PC leads/[id] GET 行级守卫 | 0.5h | 易（同上） |
| 3 | **P0-3** PC leads/[id] DELETE 行级守卫 | 0.5h | 易 |
| 4 | **P0-4** PC leads/[id] PUT 限制 sales 改 salesUserId | 1h | 中（要测两种角色路径） |
| 5 | **P1-6** sales-view KPI 跨校区聚合 | 1h | 中（造跨校账号验证） |
| 6 | **P1-7+P1-8** follow-up campusId 一致性（两条一起修） | 1.5h | 中 |
| 7 | **P1-5** follow-ups GET 改 lead.salesUserId 过滤 | 0.5h | 易（先和你对齐语义） |
| 8 | **P1-9** lead 终态守卫 | 1h | 中（业务确认）|

**总工时估算（P0+P1 全修）：~6h** + 2h 写 verify 脚本 + 1h prod 验证 = **9-10h 一个工作日内可全收**。

---

## 🤝 下一步交给你

请勾选要修的项（直接回复编号即可）：
- [ ] P0-1 PC follow-ups POST 行级守卫
- [ ] P0-2 PC leads/[id] GET 行级守卫
- [ ] P0-3 PC leads/[id] DELETE 行级守卫
- [ ] P0-4 PC leads/[id] PUT 禁止 sales 转单
- [ ] P1-5 PC follow-ups GET 过滤语义调整
- [ ] P1-6 sales-view KPI 跨校区聚合
- [ ] P1-7 follow-up campusId 一致性
- [ ] P1-8 createFollowUp service 三角校验
- [ ] P1-9 Lead 终态守卫
- [ ] P2-10 ~ P2-14（参考）
- [ ] P3-15 ~ P3-18（参考）

确认后我按 CLAUDE.md Phase 2「Autonomous Execution」模式实施：
1. 每修一项跑 verify-leads-*-dev.mjs 自验
2. 全绿后批量 commit
3. `./deploy.sh prod ssh-deploy` 部署
4. prod Playwright 验证
5. 沉淀 lessons.md 新增条目
