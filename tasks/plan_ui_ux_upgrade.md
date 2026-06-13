# UI/UX 系统性升级 — 规划与调研（Phase 1）

> 触发：用户希望借助 https://github.com/Leonxlnx/taste-skill 把 EMS 全部 UI/UX 提升到新高度。
> 状态：v1 全量方案（sage 绿 + 浓郁侧栏 + 字体 + 暗色）已 **git revert**（色相错误 + 变量过多）；**v2 克制版已落地验证**（配色令牌 + 图表去蓝 + 缺课语义色）。权威规范见下方「品牌色彩系统（v2 最终版）」。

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
- 待评估：`CLASS_STATUS` 的「已结课」用了 red destructive，但结课是正常终态、语义欠妥，后续单独理顺终态色。

## 品牌字体（来自 VI 手册 PDF 元数据，确凿）
> v2 状态：**本轮未做字体**（v1 字体已随回退移除）。以下为手册字体规范留存，待后续单独小步推进。
- 中文标准字体：思源黑体 CN（Source Han Sans CN / Noto Sans SC），开源 → next/font 子集化加载，系统 PingFang SC / Microsoft YaHei 兜底。
- 英文/数字：Gotham Rounded（商业付费，web 不可直用）→ 开源圆体替代 Nunito（调性最近、字重全、数字清晰）。
- 装饰圆体 Aguazyuan：仅 logo/营销标题，后台不引入。
- 财务/数据表格数字：启用 tabular-nums（font-feature-settings 'tnum'）解决列对齐。
- VI 手册 40 页（标准字体含 SourceHanSansCN Normal/Medium + GothamRounded Medium/Bold）；标准色页因 Bash 环境不稳未逐页取，黄色精确值落地后截图校。

## 待用户决策（AskUserQuestion 收口中）
1. 投入范围/深度（L1 / L1+L2 / 全量 L1+L2+L3）
2. 品牌色浓淡基调（克制专业 / 品牌浓郁 / 沉浸式）
3. 优先聚焦界面（多选）

## ✅ 用户已拍板（2026-06-13）
1. 范围：**全量 L1+L2+L3**（最彻底）
2. 浓淡：**品牌浓郁版**（侧栏整块 sage 绿色块 + 黄/白 active；顶栏白底；主体中性灰白）
3. 优先界面：**全覆盖**（首页/仪表盘 · 数据列表/表格 · 订单/详情/对账 · 表单/弹窗+登录公共页）

## 执行蓝图

### L1 设计令牌品牌化 + 字体（地基，零功能风险）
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

### L2 暗色模式 + 导航/IA（浓郁版侧栏）
- next-themes ThemeProvider + 顶栏切换（header.tsx）
- sidebar.tsx 浓郁版重构：sage 色块底 + 分组（学员/教学/财务/运营/系统）+ 可折叠 + 黄 active 条 + 徽标统一
- 暗色全站回归

### L3 全界面巡检精修（4 批，按优先级）
- 批1 首页/角色仪表盘：6 角色 widgets、KPI 卡、图表品牌色、空/加载/错误态
- 批2 数据列表/表格：密度、tabular-nums 对齐、空态、分页、骨架屏、行 hover
- 批3 订单/详情/对账：信息层级、状态 Badge 品牌化、对账弹窗、死锁 banner
- 批4 表单/弹窗 + 登录/签约公共页：表单态、focus ring、Dialog、公共页观感
- 每批：redesign 审计清单逐项过 + Playwright 截图自验 + **零业务逻辑改动**

### 验证与铁律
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

---
### ❌ 以下为 v1 存档（commit d4326da/d191411，已 git revert b63feab；仅留复盘，勿照搬）

#### ~~L1 设计令牌 + 字体（commit d4326da）~~ — 已回退
- globals.css 重写 shadcn v4 :root/.dark + @theme inline，sage 绿色阶 + 黄 accent + 中性灰
- next/font/local self-host Nunito（容器无法访问 Google，故 self-host）+ 中文系统栈思源黑→PingFang
- 验证：body rgb(252,253,251) / 主按钮 rgb(63,99,49)=brand-700 / 字体 Nunito，全部命中
- 用户已确认看到颜色变化 ✓

### ✅ L2 暗色模式 + 浓郁版侧栏（commit d4326da）— 已验证
- 自实现轻量 theme（use-theme + FOUC 内联脚本 + suppressHydrationWarning），零依赖（未用 next-themes）
- header 加亮/暗切换按钮；sidebar 深 sage 绿底 + 6 分组 + 黄 active 条 + 黄 logo/头像点缀
- 验证（scripts/ui-verify.mjs 自登录）：侧栏 light rgb(49,72,40)/dark rgb(20,28,17)，暗色 body rgb(18,23,18)，OK

### ✅ L3-1 图表/仪表盘配色（commit d191411）— 已验证
- 热力图/漏斗/饼图/今日课表 蓝色调色板 → 品牌 sage 绿 + chart token
- reports/home 页编译无 "unknown utility" 报错

### ⏳ L3 剩余精修 backlog（需逐处判断 + 暗色适配，待推进）
- **蓝色信息框/链接（24 处 / 15 文件）**：链接→primary；纯说明框→bg-muted（暗色安全）；语义"干净"态→brand 绿
  - 核心：finance/payment-review-dialog、orders/[id]/{page,order-refund-dialog,payment-dialog,period-transfer-*}、orders/create/order-item-periods-editor
  - 次要：franchise/*、students/[id]/transfer-campus-dialog、components/payment-dialog、homework-editor
- **状态徽标语义色统一（25+ 文件）**：green/amber/red 语义色审阅；散落 gray-xxx → muted-foreground（暗色适配）
- **公共签约页**（sign/[id]、sign/order/[orderId]）：大量 gray/blue → token，customer 首屏观感
- **L3 批2 表格**：密度/空态/骨架屏/行 hover（多数已随 token 自动品牌化，余补充态）
- **L3 批4 表单/弹窗**：focus ring/表单态（多数已随 token 化）
- 注：known issue — auth.setup.ts 硬编码 admin/abc123 对当前 dev DB 失效（rollback 所致），验证改用 scripts/ui-verify.mjs（读 .env.test.local ADMIN_PASS）

### 环境备忘（避免重复踩坑）
- dev 是 `npm run dev` + NODE_ENV=development；`.next` 命名卷 nextcache_claude 会缓存旧 CSS
- 改 CSS/token 后须 `docker exec app-claude sh -c 'rm -rf /app/.next/*' && docker restart app-claude`（组件 .tsx 改动 fast-refresh 自动生效，无需清缓存）
- 容器无法访问 Google（字体 self-host）；宿主可访问 jsdelivr/npmmirror
