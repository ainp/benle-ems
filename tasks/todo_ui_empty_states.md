# 空状态 + onboarding 打磨 — 档1（首屏空态 + CTA 引导）2026-06-13

## 决策（用户两次拍板）
- 方向 = 空状态 + onboarding；范围 = **档1**：建可复用 `<EmptyState>` 组件作地基 + 采用到 ~8 个高频/首次进入页；**onboarding 折进空态**（"你还没有X,点此创建第一个"即引导），不另做分步 tour（内部 B2B 员工系统,tour 属过度设计）。
- 原则:克制,不重蹈 v1「铺太满」。报表纯「暂无数据」不在本档(收益递减)。

## 现状（勘察）
- 无 `EmptyState` 复用组件;89 文件各写各的空态;无任何 onboarding 系统。
- 共享 DataTable 仅 2 处引用 → 表格大多各页自写,铺开靠逐页采用。
- 两极:多数裸「暂无数据」(无图标/无引导),少数已带 CTA(schools/qr-codes/courses-sku)。

## 地基
- [x] 建 `src/components/ui/empty-state.tsx`:品牌化(仅 muted/foreground token,零硬编码色) + 可选 icon + title + 可选 description + 可选 action(CTA 插槽) + size('default' 整页 / 'sm' 卡内/表内)。
- [x] 共享 `components/data-table/data-table.tsx` 加可选 `emptyState` 插槽(默认回退「暂无数据」,向后兼容);空行容器改 p-0 让 EmptyState 完整呈现。

## 采用页清单（实际落地 6 个高价值首屏 + 表组件）
- [x] orders `/orders/page.tsx` — 裸态升级:**筛选无结果**(Search 图标)vs **真空**(ShoppingCart + CTA「新建订单」→`/orders/create`)分流
- [x] classes `class-table.tsx` — 空态加 CTA「新增班级」(父页传 `onCreate=openCreateClass`,教师亦可建班)
- [x] classes `classroom-table.tsx` — 「暂无教室」裸文案 → EmptyState + CTA「新增教室」(DoorOpen 图标)
- [x] students `/students/page.tsx` — 经共享 DataTable `emptyState` 插槽:筛选无结果 vs 真空(Users + CTA「新增学生」)
- [x] marketing `/marketing/page.tsx` — 经插槽 + **四场景分流**(未跟进/今日/筛选无果/真空 CTA「新增线索」)
- [x] schoolin `student-grid.tsx` — 「未选学校」onboarding 面板标准化(Network 图标,保留 PII 说明)+「请选班级」中间态(ListTree)
- [x] notifications `/notifications/page.tsx` — 收件箱空:筛选无果 vs 真空(Inbox 图标,只读无 CTA)

> 刻意未做:schoolin 左两窄列(w-72)紧凑占位保持原样(EmptyState 过大);settings 字典本就带 CTA 文案(已是好空态,强转属档2全站清扫);PC 无作业列表页(作业走小程序)。

## 验证
- [x] tsc exit 0
- [x] 重建容器 + `verify-empty-states-dev.mjs` 12/12 全绿(orders 内联 / students+marketing 插槽 / schoolin 面板:标题+图标 svg+图标圆底 muted 低饱和 rgb(241,245,249) 三查)
- [x] 回归 `verify-brand-tokens-dev.mjs` 全绿(配色 token 未受影响)

## 明确不做
- 分步 tour / 首登 welcome 面板(档3,过度设计)
- 全站 89 处地毯式替换(档2)
- 字体/暗色/布局(v1 翻车源)

---

# 档2 — 全站空态地毯式清扫（系统化 + 克制）2026-06-14 ✅ dev 完成（用户拍板：全量 6 波 + 加动效）

## 落地结果（dev 全绿）
- **EmptyState 采用从 9 → 67 文件**；61 源文件改动（净 +260/-133，块替换带来删减）。
- **全局入场动效**：EmptyState 复用既有 `animate-fade-up`（globals.css，opacity+translateY 12px，cubic-bezier(0.16,1,0.3,1)，prefers-reduced-motion 自动禁用）+ `animated` prop 可关。
- **杠杆点（1 改惠及 N）**：`components/ui/empty-state.tsx`（动效）+ `data-table.tsx` 默认兜底 + reports `data-table/heatmap/funnel/compare` + home widgets `data-list/today-schedule/bar-comparison`（加 `emptyIcon` 可选）。
- **6 波 + 补做**：settings 18 / students 活文件 6（tab-lead/deposits/attendance/orders/badges 为 0 引用死文件**跳过**，遵 lessons #292）/ classes 8（已有 div+icon 结构统一到组件）/ finance 5 / franchise 7 / remedials+class-hours 4 / 补做 8（data-table 兜底、notification-bell、marketing follow-up/visit、home-finance、reports/legacy×3）。
- **手段**：3 个显式逐文件精确全行 codemod（scripts/codemod-empty-states-{settings,students,batch4}.mjs，遵 lessons #295 不用 sed 裸替换）+ 多行块用 Edit 精确替换。
- **验证**：`tsc` 0 错（每波）；`docker restart app-claude` 重建（lessons #294，禁主机另跑 build）；`verify-empty-states-d2-dev.mjs` 12/12（orders/class-hours/remedials × {标题+svg+muted圆底+animate-fade-up}）；回归 `verify-empty-states-dev.mjs`（档1）+ `verify-brand-tokens-dev.mjs` 全绿；`next lint` 改动文件零新增告警。

## 明确不做（克制保留，已逐项核对）
- **正向状态**：`✅ 暂无冲突`（holiday-conflicts）、`暂无待办` badge（todo-card）。
- **字段级内联**：remedial 系 dialog 4 处「本校区暂无未来排课/可用排课」、homework-create-dialog「该排课暂无考勤记录」（max-h 160 紧凑 picker）、member-user-select（max-h-56 typeahead）、proxy/import-holidays 内联提示、period-transfer/period-class-picker 下拉占位、campus-switcher 下拉、content-renderer 内容兜底。
- **下拉 SelectItem**：settlement-generate `<SelectItem disabled>暂无加盟商`。
- **死文件**：students/[id]/tab-{lead,deposits,attendance,orders,badges}（0 引用，不删不打磨）。
- 字体/暗色/布局（v1 翻车源，不碰）。

---
## 原始规划（保留）
# 档2 — 全站空态地毯式清扫（系统化 + 克制）2026-06-14（规划阶段）

> 用户指令：用 taste-skill（redesign-existing-projects + minimalist-ui）做"细节打磨"。
> 档1 已建 `<EmptyState>` 地基并采用 6 页；档2 = 把全站 ~90 处各写各的裸 `<p>暂无xx</p>` 收敛到统一组件。

## 设计准则（两 skill 提炼 + 项目克制铁律裁剪，遵 lessons #295"不照搬 skill"）
1. **统一来源**：全部走 `<EmptyState>`（档1 组件），消灭 ~90 处散落裸文案。
2. **图标语义化**：配语义 Lucide 图标——**坚决不换图标库**（两 skill 都建议弃 Lucide，但 redesign 自身铁律"不迁移库/不破坏功能/小步可审" + 全仓 lucide-react + lessons #295 警示，照搬即巨幅 scope creep）。muted 圆底已是 minimalist 的低饱和处理。
3. **文案纪律（redesign Content）**：句子化、主动语态、无感叹号、无 AI 套话；**真空 vs 筛选无果分流**（有 filter 处必分）。
4. **CTA 节制**：仅"用户即创建者 + 有明确主操作"处给 CTA（settings 管理类、franchise 管理类）；**只读明细 tab 不给 CTA**（学生明细各 tab、考勤/课时记录——创建入口不在这）。
5. **size 分级**：整页/主列表 = `default`；卡内/Tab 内/dialog 内 = `sm`。
6. **杠杆点优先**：升级 3 个已带 `emptyText` prop 的共享组件（一改惠及 20+ 调用方）。
7. **动效（minimalist，可选）**：给 EmptyState 加极轻 fade-in（opacity+translateY 8px，cubic-bezier(0.16,1,0.3,1)，仅 transform/opacity）。**全局组件改动，影响所有空态——待用户拍板是否纳入**。

## 明确不做（克制，避免 v1"铺太满"翻车）
- **正向状态文案**：`✅ 暂无冲突`（holiday-conflicts）、`暂无待办` badge（todo-card）——不是空列表，套大组件是过度设计。
- **下拉 SelectItem 占位**：`<SelectItem disabled>暂无加盟商`（settlement-generate）。
- **字段级内联提示**：remedial 系 dialog 的"本校区暂无未来排课/可用排课"（4 处，属表单字段提示非列表空态）、proxy"暂无可配置项"、import-holidays"暂无该年份"。
- **users-tab 单元格 `emptyText="-"/"无"`**：字段缺省占位，非空态。
- 字体/暗色/布局（v1 翻车源，不碰）。

## 分批执行（6 波，每波独立 tsc + 重建容器 + verify 脚本 + 无回归断言）

### Batch 0 — 杠杆共享组件（1 改惠及 N）
- [ ] `components/home/widgets/data-list.tsx` `emptyText` → EmptyState(sm) 渲染 + 可选 `emptyIcon`
- [ ] `components/home/widgets/today-schedule.tsx` 同上
- [ ] `components/home/widgets/bar-comparison.tsx` 图表空态
- [ ] `components/reports/data-table.tsx` `emptyText` → EmptyState(sm)
- [ ] `components/reports/heatmap-chart.tsx` / `funnel-chart.tsx` / `compare-table.tsx` 图表空态
- 惠及：home {sales,teacher,campus,reception,finance} + reports {exec/campus-matrix,balance-sheet,finance/in-flight,sales/*} 等 ~20 调用方零改动受益

### Batch 1 — settings（~17 表格/卡片空态）
campuses / discount-policies / courses-{category,level,list}-section / goods / transfers / dicts / school-dict / roles / users(filter分流) / schools / qr-codes(CTA) / merchant-accounts(CTA) / holidays-data / holiday-preset-sources / courses-sku-dialog
→ 多为 TableRow colSpan；管理类配语义图标 + CTA

### Batch 2 — students/[id] 明细 tabs（~11，全 size=sm，只读不给 CTA）
tab-lead / tab-deposits / tab-attendance / tab-orders / tab-class-hours / tab-badges / student-orders-tab / student-deposits-tab / student-attendance-tab / page.tsx(线索·勋章两处)

### Batch 3 — classes/[id] 明细 + dialogs（~10，size=sm）
attendance-dialog / student-list / schedule-table / homework-create-dialog / page.tsx(排课·补课) / attendance-view-dialog / homework-tab / enroll-student-dialog(filter分流)

### Batch 4 — finance + admin/franchise（~13）
finance：supervise-tab / finance-supervise-tab / finance-refund-tab / page / payment-tab（多只读监管列表）
franchise：organizations/page(CTA) / member-user-select(filter) / data-export-tab / agreements-tab(CTA) / members-tab(CTA) / settlements/dashboard-tab / campuses-tab(HQ) / settlements/page

### Batch 5 — remedials + class-hours（~4）
remedials/page / pending-tab / class-hours/page / class-hours/ledger-dialog
→ remedial dialog 内联提示**不动**（已列入"明确不做"）

## 验证策略（沿用档1 verify-empty-states-dev.mjs 模式）
- 每批：`tsc --noEmit` exit 0 + `docker restart app-claude`（lessons #294 dev 须 restart 走完整 build，禁主机另跑 build）+ Playwright 断言（标题文案 / 图标 svg 存在 / muted 圆底低饱和 rgb / 真空vs筛选分流）+ 回归 `verify-brand-tokens-dev.mjs`。
- 合并验证脚本 `verify-empty-states-d2-dev.mjs` 覆盖各批关键页。

## 工作量估计
~46 文件 / ~56 处转换，6 波。纯展示层、机械替换 + 克制判断，**零业务逻辑/数据改动**，回归风险低。
