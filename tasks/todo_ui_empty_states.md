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
