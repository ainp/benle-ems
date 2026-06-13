# UI/UX 系统性升级 — 规划与调研（Phase 1）

> 触发：用户希望借助 https://github.com/Leonxlnx/taste-skill 把 EMS 全部 UI/UX 提升到新高度。
> 状态：✅ 调研完成 → ⏳ 待用户拍板范围/主色/界面优先级 → 未动代码。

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

## 品牌色（已由用户锁定 — 本乐戏剧 Beloved Drama）
权威规范色：**C33 M15 Y39 K0**（sage green / 柔和灰绿），屏幕约 #A8BC98（HSL ≈100° 22% 67%）。
辅证物料：东莞学英语展架（C 端营销用鲜亮 teal+黄+童趣，非后台基调）、2026 DILE 手册、logo（白竖条+黄双圆点）。
> 注：规范色偏浅，不能直接做按钮/文字（对比度不足）；以其色相(黄绿 hue≈100°)为锚点生成绿色阶。
- brand-100/200 极浅 sage #EDF1E8/#D9E2CF → hover/selected 浅底、标签底
- brand-300 = 规范色 #A8BC98 → 品牌氛围/浅色区块/边框
- brand-500 中绿 #7C9468 → 图表主色/次级强调
- brand-700 深橄榄绿 #52673F → 主按钮/active/链接/数字强调（白字 WCAG AA ✓）
- accent-yellow = logo 黄 #F5D547 → 徽标点/selected chip/图表第二色/点缀（禁做正文文字/大面积文字背景）
- **运用铁律**：绿做强调不做大面积底；主体中性灰白（数据为王）；中性灰带一点黄绿色温与品牌和谐。
- 暗色模式：sage/黄在深底上出彩，重点校 token 对比度。
- 落地第一步即截图给用户校色（CMYK→sRGB 无唯一解）。

## 品牌字体（来自 VI 手册 PDF 元数据，确凿）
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

## 实施进度（2026-06-13）

### ✅ L1 设计令牌 + 字体（commit d4326da）— 已验证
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
