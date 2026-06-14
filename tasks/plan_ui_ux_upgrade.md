# UI/UX 系统性升级 — 规划与调研（Phase 1）

> 触发：用户希望借助 https://github.com/Leonxlnx/taste-skill 把 EMS 全部 UI/UX 提升到新高度。
> 状态：v1 全量方案（sage 绿 + 浓郁侧栏 + 字体 + 暗色）已 **git revert**（色相错误 + 变量过多）；**v2 克制版已落地验证**（配色令牌 + 图表去蓝 + 分层语义色 + 列表选中态 + 颜色收口 + 空状态档1）。权威色彩规范见下方「品牌色彩系统（v2 最终版）」。
>
> 📍 **读文档先看这里**：本文档含 v1（已作废）与 v2（现行）两套方案，时间顺序交错。**当前权威现状 ＝ 文末「实施进度」节**；中段「v1 历史方案存档」（待用户决策 / v1 浓郁版拍板 / v1 执行蓝图）仅留复盘，**勿照搬**。

## 调研结论

### taste-skill 本质
- 给 AI agent 读的"设计品味规则集"（SKILL.md），`npx skills add` 安装，非运行时库。
- 三旋钮：DESIGN_VARIANCE / MOTION_INTENSITY / VISUAL_DENSITY。
- **核心技能明确声明 NOT for dashboards / data tables / multi-step forms** —— 而 EMS 几乎全是这些。
- 直接照搬营销页技能（非对称 hero / 滚动编排 / marquee / 毛玻璃 / 营销文案规则）对后台不适用甚至有害。
- **可用子集**：① redesign-skill 方法论（扫描→诊断→精修，保技术栈、零重写、高影响低风险）；② 核心规则的"系统级正确性"部分（一致性锁/交互全周期状态/WCAG AA/reduced-motion/暗色/动机化动画/规避 AI-tells/"别用 shadcn 默认态"）；③ minimalist-skill 克制美学最契合后台。

### 现状基线诊断
- 设计 token = 100% shadcn 默认 slate（globals.css:5-41），零品牌化。
- 无 next/font（layout.tsx:27 仅 antialiased），系统默认字体栈，数字非等宽。
- 暗色模式半成品：globals.css:3 声明 @custom-variant dark，但 @theme 无 .dark token、无 ThemeProvider。
- sidebar.tsx 固定 240px 灰阶，14 项平铺无分组/折叠/主色高亮。
- 基础设施完整：shadcn 22 组件 + recharts + sonner + lucide + tanstack-table。→ 适合"精修"而非"重建"。

## 推荐方案（三层可叠加）
- L1 设计令牌品牌化（零功能风险）：next/font + 重写 @theme token（主色锁死/圆角/阴影/chart）+ 等宽数字。
- L2 暗色模式 + 导航/IA：.dark token + ThemeProvider + 切换；sidebar 分组/折叠/主色 active。
- L3 全界面巡检精修：redesign 审计清单逐页过（骨架/空态/错误态/表格密度对齐/表单弹窗/focus/对比度/克制 CSS 过渡）。

## 铁律约束
- 只动视觉层，绝不碰业务逻辑/数据/状态机；新增依赖须进 package.json。
- 每页改完截图自验；dev 改码后 docker restart app-claude 重建（lessons #141）。

## 品牌色彩系统（v2 最终版 — 2026-06-13 已落地并验证）

> ⚠️ **v1（commit d4326da，已 git revert b63feab）色相错误**：用的 sage 灰绿 `#A8BC98` 不是手册标准色（实为明亮青绿 `#32B6A0`）；且深绿大色块侧栏过满 + 字体/暗色/全站换色一起上变量过多 → 整体"墨绿面目全非"，已全部回退。以下为对齐手册 A-4.2 重做的**权威规范**。

### 一、品牌标准色（手册 A-4.2，PANTONE 锁定）
| 角色 | HEX | RGB | HSL（精确） | PANTONE / CMYK |
|---|---|---|---|---|
| 主色·青绿 | `#32B6A0` | 50,182,160 | `hsl(170 56.9% 45.5%)` | 3265C / C70 M0 Y45 K0 |
| 辅色·黄 | `#FFE100` | 255,225,0 | `hsl(53 100% 50%)` | 115C / C0 M10 Y100 K0 |
> Tailwind 把 `hsl(170 56.9% 45.5%)` 精确编译为 `#32b6a0`（与手册零误差）；用 `hsl(170 57% 46%)` 会偏成 `#32b8a2`（差 2/255）——故 globals.css 用精确小数 HSL。

### 二、双层青绿体系（核心决策：标准色 ≠ 交互色）
中亮青绿 `#32B6A0` 配白字 WCAG 仅 **2.5:1**（不能做按钮/文字）。故拆两层，色相一致、明度分层：
- **标准色 `#32B6A0`（亮青绿）** → 只用于**图表数据可视化**（无前景文字对比，最能体现品牌）。
- **交互深青绿 `#1B796D` = `hsl(172 64% 29%)`** → 按钮 / 选中 / 侧栏 active / focus ring / 链接（配白字 **5.25:1** ✓）。

### 三、图表色板 `--chart-1~5`（以青绿为主，黄点缀）
| token | HSL | 色 | 用途 |
|---|---|---|---|
| chart-1 | `170 56.9% 45.5%` | 主青绿 #32B6A0 | 主数据系列（折线/柱/环/漏斗）|
| chart-2 | `168 45% 64%` | 浅青绿 | 次系列 |
| chart-3 | `47 95% 55%` | 品牌黄（白底降饱避刺眼）| 点缀系列 |
| chart-4 | `194 44% 52%` | 青蓝（邻近协调）| 对比系列 |
| chart-5 | `22 78% 62%` | 暖橙（少量）| 对比系列 |
> 热力图青绿 4 档色阶（明度 86%→36%）走 inline style（动态拼 `bg-[hsl(...)]` 类 Tailwind 静态扫不到会丢样式）。

### 四、分层语义色（与品牌色解耦）
| 语义 | 色 | 场景 | 实测对比 |
|---|---|---|---|
| 🔴 错误/失败/危险 | red `destructive` | 任务失败、死锁、删除、各类"已取消"终态 | — |
| 🟠 警告/需注意 | 琥珀 `warning`(amber-100/800) | **缺课**、待对账 | 6.36:1 |
| ⚪ 常态 | 中性 secondary/outline | 请假、待开始 | — |
| 🟡 品牌强调 | 品牌黄 `#FFE100` | logo / 空状态 / 引导（**纯装饰，不背语义**）| — |
| 🔴 待办计数 | red 红点 | 99+ 徽标（业界通用未读信号）| — |
> 原则：**品牌色 ≠ 语义色**。品牌黄白底对比仅 **1.31:1**，禁做提醒文字/Badge。Badge 已加 `warning` variant 承载"警告"语义。

### 五、CSS 令牌实现（globals.css，单一来源）
- `:root` 裸 HSL 变量（`--brand`/`--chart-1~5`/`--border`/`--muted`/`--muted-foreground`）→ 供 recharts 内联 `hsl(var(--xxx))`；**顺带修复了组件原本引用这些裸变量却从未定义、长期失效的隐藏 bug**。
- `@theme` 输出 `--color-*` 工具类令牌（primary/ring/sidebar-primary/accent/chart 等）。
- recharts 硬编码蓝 `hsl(217 91% 60%)` / `bg-blue-*` 全部 → `hsl(var(--chart-1))` / `bg-chart-1` / `bg-primary`。

### 六、克制范围（吸取 v1 教训）
- 侧栏**浅色中性**，青绿只点在 logo + active 选中项（用户拍板"克制浅色"，否决 v1 深绿色块）。
- 本轮只动**配色令牌 + 图表数据色 + 缺课语义色**；**不动字体、不动暗色、不动布局**（v1 变量过多是翻车主因）。
- 暂保留（有意，非遗漏）：info 浅蓝提示框、零散外链蓝字（信息/链接语义，非品牌主色）；"进行中/待开始/已结束"状态蓝绿灰（三态需区分）。
- ✅ 已理顺：`CLASS_STATUS`「已结课」原 red destructive（红=取消/错误语义）→ 改 `muted` 灰归档态（结课是正常终态）。详见文末 §v2 后续增量收口。

## 品牌字体（来自 VI 手册 PDF 元数据，确凿）
> v2 状态：**本轮未做字体**（v1 字体已随回退移除）。以下为手册字体规范留存，待后续单独小步推进。
- 中文标准字体：思源黑体 CN（Source Han Sans CN / Noto Sans SC），开源 → next/font 子集化加载，系统 PingFang SC / Microsoft YaHei 兜底。
- 英文/数字：Gotham Rounded（商业付费，web 不可直用）→ 开源圆体替代 Nunito（调性最近、字重全、数字清晰）。
- 装饰圆体 Aguazyuan：仅 logo/营销标题，后台不引入。
- 财务/数据表格数字：启用 tabular-nums（font-feature-settings 'tnum'）解决列对齐。
- VI 手册 40 页（标准字体含 SourceHanSansCN Normal/Medium + GothamRounded Medium/Bold）；标准色页因 Bash 环境不稳未逐页取，黄色精确值落地后截图校。

---

> # 📦 v1 历史方案存档（已作废 · 勿照搬）
>
> ⚠️ 从这里到下方「实施进度」之前的全部内容（待用户决策 / v1「浓郁版」拍板 / v1 执行蓝图 L1-L3）描述的是 **v1 全量方案**，已于 2026-06-13 `git revert b63feab`。
> 用户随后**推翻了"浓郁深绿侧栏"**，最终落地的是 **v2 克制浅色版**。本节仅留复盘价值，**当前权威现状请直接跳到文末 §实施进度 → ✅ v2 克制版**。

---

### （v1 存档）当时待用户决策
1. 投入范围/深度（L1 / L1+L2 / 全量 L1+L2+L3）
2. 品牌色浓淡基调（克制专业 / 品牌浓郁 / 沉浸式）
3. 优先聚焦界面（多选）

### （v1 存档 · 已被 v2 推翻）v1 用户拍板「浓郁版」
1. 范围：**全量 L1+L2+L3**（最彻底）
2. 浓淡：**品牌浓郁版**（侧栏整块 sage 绿色块 + 黄/白 active；顶栏白底；主体中性灰白）
3. 优先界面：**全覆盖**（首页/仪表盘 · 数据列表/表格 · 订单/详情/对账 · 表单/弹窗+登录公共页）
> ⚠️ 已被取代：v2 改为**克制浅色侧栏**（青绿只点 logo + active 选中项），此"浓郁版"不再执行。

### （v1 存档）v1 执行蓝图（L1+L2+L3 全量 · 浓郁版）

#### L1 设计令牌品牌化 + 字体（地基，零功能风险）
- **L1a globals.css 重写**：改 shadcn v4 标准 `:root/.dark + @theme inline` 模式（支持暗色）。
  - sage 绿色阶 brand-50..900（锚点规范色 #A8BC98）
  - 黄 accent（brand-yellow + foreground）
  - 中性灰带黄绿色温（替换 shadcn 冷 slate）；primary=brand-700（白字 AA）
  - sidebar token = 浓郁版（深 sage 绿底 + 浅字 + 黄 active）
  - chart-1..5 品牌化（sage 主 + 黄 + teal/橙呼应展架与吉祥物）
  - light+dark 双套 token 一次定义（暗色 L2 启用）
  - **铁律**：保留所有原有 utility 名（尤其 sidebar-background），否则全站崩
- **L1b 字体**：layout.tsx 接 next/font（Noto Sans SC + Nunito）+ tabular-nums；构建期网络受限则 self-host 子集兜底
- 验证：重建 dev → Playwright 截首页/列表 → **截图校色（用户确认 sage/黄还原度）**

#### L2 暗色模式 + 导航/IA（浓郁版侧栏）
- next-themes ThemeProvider + 顶栏切换（header.tsx）
- sidebar.tsx 浓郁版重构：sage 色块底 + 分组（学员/教学/财务/运营/系统）+ 可折叠 + 黄 active 条 + 徽标统一
- 暗色全站回归

#### L3 全界面巡检精修（4 批，按优先级）
- 批1 首页/角色仪表盘：6 角色 widgets、KPI 卡、图表品牌色、空/加载/错误态
- 批2 数据列表/表格：密度、tabular-nums 对齐、空态、分页、骨架屏、行 hover
- 批3 订单/详情/对账：信息层级、状态 Badge 品牌化、对账弹窗、死锁 banner
- 批4 表单/弹窗 + 登录/签约公共页：表单态、focus ring、Dialog、公共页观感
- 每批：redesign 审计清单逐项过 + Playwright 截图自验 + **零业务逻辑改动**

#### 验证与铁律
- 纯视觉层，绝不碰业务逻辑/数据/状态机；新依赖进 package.json
- dev 改码 `docker restart app-claude` 重建（lessons #141：NODE_ENV=production chunk 漂移）
- 每阶段截图自验，关键节点请用户确认（尤其 L1 校色）
- shadcn 组件改 variant/样式，不改 API

---

## 实施进度

### ✅ v2 克制版（2026-06-13，当前生效）— 已验证
- 配色令牌：primary/ring/侧栏 active = 交互深青绿 `#1B796D`（白字 5.25:1）；chart-1~5 = 青绿主 + 黄 + 青蓝/橙；标准色 `#32B6A0` 精确入产物
- 图表去蓝：trend/donut/bar/pie/heatmap/funnel 6 组件硬编码蓝 → 品牌色板
- 缺课语义：destructive 红 → `warning` 琥珀（6.36:1）；任务失败保留红
- 侧栏：浅色中性 + active 深青绿实色白字 + logo 青绿
- 验证：`verify-brand-v2-dev.mjs`（body 白/侧栏 active/按钮/折线/SVG var proof + 双对比度）+ `verify-semantic-color-dev.mjs` 全绿；tsc 0 错
- 范围克制：未动字体/暗色/布局

### ✅ v2 后续增量收口（2026-06-13，均已落地验证）
- **A+B+C+D 颜色收口**（commit `460be05`）：统一 7 色语义板 + 消灭散落硬编码蓝（信息框/链接/语义态按语义分流，详见 `todo_ui_brand_v2.md`）
- **硬编码蓝清零补漏**（commit `e894f46`，Codex 复审）：补修内联 chart 蓝 + PDF 标题蓝遗漏
- **列表选中态统一**（详见 `todo_ui_brand_v2.md`）：schoolin 学校/班级 + grade-cascader 弱 `bg-accent`（几乎看不出选中）→ `SELECTED_ITEM_CLASS`（浅青绿底 + 深青绿粗字 + 左缘品牌竖条）；`verify-schoolin-selection-dev.mjs` 全绿
- **空状态打磨档1**（commit `d2554be`，详见 `todo_ui_empty_states.md`）：建 `EmptyState` 复用组件 + 共享 DataTable `emptyState` 插槽 + 6 高频首屏接 CTA 引导（orders/classes/students/marketing/schoolin/notifications）；`verify-empty-states-dev.mjs` 12/12 全绿
- **状态终态色理顺**（`CLASS_STATUS`「已结课」红→灰）：① `badge.tsx` 新增 `muted` variant（`bg-muted text-muted-foreground`，与 `today-schedule` finished 归档态全站统一）② 两处 `CLASS_STATUS` 定义（`classes/types.ts` 列表 + `classes/[id]/class-detail-types.ts` 详情）status=3 由 `destructive`→`muted` 并补联合类型 `| "muted"`。语义：结课是正常终态，红 destructive 是「已取消」语义（见 SCHEDULE_STATUS/REMEDIAL_STATUS 的「已取消」）。③ **顺带修全站 muted 文字无障碍**：像素验证发现 `muted-foreground` 配 `muted` 底仅 4.34:1（<WCAG AA 4.5），`globals.css` 两处（裸变量 line19 + `@theme` 令牌 line46）`--muted-foreground` L 46.9%→43%（对比度→5.0:1，色相/饱和不变，全站 6 处 muted 用法统一受益）。tsc 0 错；`verify-class-status-color-dev.mjs` 列表+详情双页全绿（bg=rgb(241,245,249) 浅灰、脱离红、对比度达标）。
- **导航 IA · 侧栏静态编辑式分组**（改动未提交）：14 项纯平铺 → 5 簇编辑式分组（首页 / 招生获客 / 交易财务 / 教务 / 系统）；段标 11px·tracking·muted·非交互·纯留白无盒子（minimalist-ui）。抽 `src/lib/nav-config.ts` 纯模块（`selectVisibleNavGroups` 退化规则：0 隐组 / 1 隐标 / ≥2 显标）供 `sidebar.tsx` 与验证脚本共用；附带 hover `duration-200` + `focus-visible:ring-1`。浓郁深色侧栏否决 + 折叠交互搁置，二者均未做。`verify-nav-ia-dev.mjs` 23/23 全绿（Part A 退化纯逻辑 14 + Part B admin DOM 9）+ tsc 0 错。详见下方 §导航 IA 实施规划。

### ⏳ 当前 backlog（v2 之后仍待推进 · 有效）
- **字体**（Noto Sans SC + Nunito + tabular-nums）：v2 刻意未动，待后续单独小步推进
- **暗色模式**：v1 做过随回退移除，目前无；若恢复需 light+dark 双套 token + ThemeProvider
- **公共签约页**（sign/[id]、sign/order/[orderId]）：大量 gray/blue → token，customer 首屏观感
- **空状态档2/档3**：全站 89 处地毯式（档2）、分步 tour / 首登 welcome（档3，倾向过度设计）

---

## 导航 IA 实施规划（Option B 静态编辑式分组）— 2026-06-13

> 用户经 taste-skill（redesign-existing-projects + minimalist-ui）打磨决策（AskUserQuestion 拍板 = **B**）。
> **明确约束**：浓郁深色侧栏「已否决」；折叠（accordion）交互「已搁置」——二者均**不做**。本方案 = 分组但全程可见、无折叠。
> 状态：**✅ 已实施并验证（2026-06-13）**。零业务逻辑改动；改动未提交。
> 实施结果：抽 `src/lib/nav-config.ts` 纯模块 + 重构 `sidebar.tsx` 分组渲染；`verify-nav-ia-dev.mjs` 23/23 全绿 + tsc 0 错 + 截图 `/tmp/nav-ia-admin.png`。
> 验证脚本工程提示：`.mjs` **静态** import `.ts` 在 tsx 下报「no export named」，须用 **动态 `import()`**（已采用）；脚本经 `npx tsx` 运行。

### 诊断（为什么做 / 做给谁）
- 当前 `sidebar.tsx:29-44` = **14 项纯平铺单列**，零分层。
- 角色可见项数：super_admin **14** / campus_admin ~10 / sales ~7 / teacher ~6 / finance ~5。
- 结论：分组收益**只对重角色（super_admin / campus_admin）成立**；对稀疏角色硬塞段标 = 「1 项也顶个标题」的噪音 → **方案必须对稀疏角色自动退化**。
- 附带问题：二级导航（`sub-nav-config.ts` 报表 4 大组）已结构化，一级却全平铺 → **一/二级 IA 语言不一致**，本方案一并统一。

### 设计依据（双 skill 透镜）
- **minimalist-ui**：分层靠「排版段标 + 宏观留白」而非色块/盒子；明确反对 accordion 与容器盒 → 「分组不折叠」正中其靶心，与「折叠搁置」天然对齐。
- **redesign-existing-projects**：保留技术栈、零重写、小步可审。**主动否决其 Phosphor 图标建议**（全站 Lucide，单换侧栏割裂一致性、超范围）。

### 分簇结构（与 AskUserQuestion 批准的预览一致）
```
（无段标，置顶）  首页
招生获客          线索管理 · 学生管理 · 校英 SchoolIn
交易财务          订单管理 · 财务管理
教务              班级排课 · 补课管理 · 课时管理
系统              数据报表 · 系统设置 · 加盟商管理 · 加盟分润 · 任务管理
```
> 实施备注：「数据报表」按批准预览置于「系统」簇；若后续觉得语义违和，可单列为无段标独立项（1 项组自动隐藏段标，天然成立）。

### 数据结构改造（`sidebar.tsx`，纯前端）
- `navItems: NavItem[]`（平铺）→ `navGroups: NavGroup[]`，`interface NavGroup { label?: string; items: NavItem[] }`。
- `label` 省略 = 不渲染段标（首页置顶簇）。
- 权限/角色过滤逻辑**完全复用现有** `visibleItems` 判定（superAdminOnly / franchiseAccess / permission / hideForRoles），仅把过滤下沉到每个 group 的 items。
- 徽标（补课 pendingRemedialCount）逻辑原样保留。

### 段标样式规范（minimalist-ui 编辑式，中文适配）
- 中文无 uppercase/small-caps → 用 **小字号(~11px) + 字间距(tracking-wider) + `text-muted-foreground` 灰 + font-medium**。
- **纯留白分层，不加盒子/背景/分隔线**（minimalist-ui 反盒子）；簇间 `mt-4`、首簇无上间距、段标与首项 `mb-1`。
- 段标**不可点击、非交互**（与折叠 accordion 的 trigger 本质区别；不加 `role=button`/`onClick`）。
- 复用现有 `--muted-foreground` token（已于状态色理顺时提到 5.0:1），**无需改 globals.css**。

### 自动退化规则（关键边缘情况）
1. 先按权限过滤每个 group 的 items。
2. 过滤后 `items.length === 0` → **整组不渲染**（含段标）。
3. 过滤后 `items.length === 1` → 渲染该项但**省略段标**（避免「1 项顶标题」噪音）。
4. 仅 `items.length >= 2` 才显示段标。
- 退化校验：sales → 「招生获客」(3 项,显标) + 订单(1 项,无标) + 「系统」(报表+设置, 显标)；teacher → 学生(1,无标) + 「教务」(3,显标) + 「系统」(2,显标)。噪音可控。

### 附带微观精修（无论方向都做 · 低风险）
- active 态：保留 v2 深青绿实色块（`bg-sidebar-primary`），确认 radius 走 `md` token。
- hover：`transition-colors` 补 `duration-200`。
- 图标：Lucide 统一 `size-4` + 默认 strokeWidth，`gap-3` 光学对齐。
- 徽标：补课计数保留 destructive 小红点（notification count 惯例），统一规格 `h-4 min-w-4`。
- 可达性：`<a>` 补 `focus-visible:ring`（当前无显式 focus ring）。
- 语义：保持 `<nav>/<ul>/<li>`；段标用非交互容器。

### 出范围（本轮不混入，均为独立 backlog 条目）
- Phosphor 图标库替换、字体（Noto/Nunito/tabular-nums）、暗色模式。

### 验证计划
- 新增 `scripts/verify-nav-ia-dev.mjs`：
  - super_admin：4 段标全在 + 14 项齐 + 顺序正确。
  - sales/teacher：稀疏退化断言（应隐藏的段标不出现、1 项组无段标）。
  - 段标样式断言（字号≈11px / muted 灰 / 非交互无 onClick）；active 态 + focus ring 属性断言。
- 改码后 `docker restart app-claude` 重建（lessons #141：dev 容器 NODE_ENV=production 无 fast-refresh）；`tsc` 0 错；截图 `/tmp/nav-ia-*.png` 自验。

### 改动面与风险
- **主**：`src/components/layout/sidebar.tsx`（flat→grouped 数据结构 + 双层渲染循环 + 段标）。
- **预期不动** `globals.css`（复用现有 muted token）。
- 风险极低：零业务逻辑 / 零路由 / 零权限逻辑变更（复用现有 filter）；回滚 = 单文件 revert。

---
### ❌ 以下为 v1 存档（commit d4326da/d191411，已 git revert b63feab；仅留复盘，勿照搬）
> 注：本区内标 ✅ 的条目表示 **v1 当时验证通过**，但均已随整体 `git revert b63feab` 作废，现状以上方 v2 节为准。

#### ~~L1 设计令牌 + 字体（commit d4326da）~~ — 已回退
- globals.css 重写 shadcn v4 :root/.dark + @theme inline，sage 绿色阶 + 黄 accent + 中性灰
- next/font/local self-host Nunito（容器无法访问 Google，故 self-host）+ 中文系统栈思源黑→PingFang
- 验证：body rgb(252,253,251) / 主按钮 rgb(63,99,49)=brand-700 / 字体 Nunito，全部命中
- 用户已确认看到颜色变化 ✓

#### ~~L2 暗色模式 + 浓郁版侧栏（commit d4326da）~~ — 当时验证通过，已随回退作废
- 自实现轻量 theme（use-theme + FOUC 内联脚本 + suppressHydrationWarning），零依赖（未用 next-themes）
- header 加亮/暗切换按钮；sidebar 深 sage 绿底 + 6 分组 + 黄 active 条 + 黄 logo/头像点缀
- 验证（scripts/ui-verify.mjs 自登录）：侧栏 light rgb(49,72,40)/dark rgb(20,28,17)，暗色 body rgb(18,23,18)，OK

#### ~~L3-1 图表/仪表盘配色（commit d191411）~~ — 当时验证通过，已随回退作废
- 热力图/漏斗/饼图/今日课表 蓝色调色板 → 品牌 sage 绿 + chart token
- reports/home 页编译无 "unknown utility" 报错

#### 🗂️ （v1 时代）L3 残留清单 — 多数蓝/语义色已被上方 v2「A+B+C+D 收口」完成，保留供查漏 + auth.setup.ts known issue
- **蓝色信息框/链接（24 处 / 15 文件）**：链接→primary；纯说明框→bg-muted（暗色安全）；语义"干净"态→brand 绿
  - 核心：finance/payment-review-dialog、orders/[id]/{page,order-refund-dialog,payment-dialog,period-transfer-*}、orders/create/order-item-periods-editor
  - 次要：franchise/*、students/[id]/transfer-campus-dialog、components/payment-dialog、homework-editor
- **状态徽标语义色统一（25+ 文件）**：green/amber/red 语义色审阅；散落 gray-xxx → muted-foreground（暗色适配）
- **公共签约页**（sign/[id]、sign/order/[orderId]）：大量 gray/blue → token，customer 首屏观感
- **L3 批2 表格**：密度/空态/骨架屏/行 hover（多数已随 token 自动品牌化，余补充态）
- **L3 批4 表单/弹窗**：focus ring/表单态（多数已随 token 化）
- 注：known issue — auth.setup.ts 硬编码 admin/abc123 对当前 dev DB 失效（rollback 所致），验证改用 scripts/ui-verify.mjs（读 .env.test.local ADMIN_PASS）

## 环境备忘（dev 容器 — 依 docker-compose.dev.yml 核实于 2026-06-13）
> ⚠️ 旧版本曾写"dev = npm run dev + NODE_ENV=development + .tsx fast-refresh 自动生效"，与 compose 实情及 lessons #141 矛盾，已订正如下。
- dev 容器 `app-claude`：**NODE_ENV=production**，启动走 `npm run build` + standalone（`node .next/standalone/server.js`），**非 `npm run dev`，无 fast-refresh**（compose line 123/185；顶部注释 line 8）。
- **任何代码改动（.tsx / CSS / token 一律）须 `docker restart app-claude` 触发重新 build**，否则 chunk hash 漂移、`_next/static/*.js` 返回 text/html（lessons #141）。
- CSS/token 改动若仍残留旧样式，重建前先清缓存卷：`docker exec app-claude sh -c 'rm -rf /app/.next/*'`（缓存卷 `app_next_cache`）。
- 容器无法访问 Google（字体须 self-host）；宿主可访问 jsdelivr/npmmirror。
