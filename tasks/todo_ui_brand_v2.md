# UI 品牌化 v2（克制版）执行清单 — 2026-06-13

## 背景：v1 翻车复盘
- 根因1：色错（用了 sage 灰绿 #A8BC98）+ 铺太满（深墨绿 rgb(49,72,40) 大色块侧栏）→ 整体"墨绿"压抑。
- 根因2：换了背景但**图表配色全是硬编码蓝** `hsl(217 91% 60%)` / `bg-blue-*`，不成体系 → "看不清"。

## v2 对齐结论（用户拍板）
- **标准色**：手册 A-4.2 —— 主绿 `#32B6A0` RGB(50,182,160) ≈ `hsl(170 57% 46%)`（PANTONE 3265C）；辅黄 `#FFE100` ≈ `hsl(53 100% 50%)`（PANTONE 115C）。
- **色彩浓度**：克制浅色 —— 侧栏保持浅色中性，青绿只点在 logo + active 选中项。
- **范围**：仅「配色令牌 + 修图表」。**不动字体、不动暗色、不动布局**。最小可验证集。

## 执行清单
- [x] globals.css：建 :root 裸变量单一来源（brand + chart-1~5 + border/muted/muted-foreground，修复原失效引用）；@theme 改 primary/accent/ring/sidebar-primary/sidebar-accent/chart-1~5
- [x] sidebar.tsx：active 改青绿实色填充（bg-sidebar-primary），hover 保持浅青绿 tint；logo 图标加 text-primary
- [x] trend-chart.tsx：3 处蓝 → hsl(var(--chart-1))
- [x] bar-comparison.tsx：默认 color → hsl(var(--chart-1))
- [x] pie-distribution.tsx：DEFAULT_COLORS → 品牌色板 var(--chart-1~5)
- [x] donut-progress.tsx：fill 蓝 → hsl(var(--chart-1))
- [x] heatmap-chart.tsx：bg-blue-* → 青绿色阶（inline style，动态类 Tailwind 扫不到）
- [x] funnel-chart.tsx：bg-blue-500 → bg-primary
- [x] 清 .next 缓存 + 重建容器 + Playwright computed-style 验证
- [x] 【Codex 复审】WCAG 对比度：交互色（primary/侧栏 active/ring）改深青绿 #1B796D，白字 5.25:1 达标（纯 #32B6A0 配白仅 2.5:1）；标准色 #32B6A0 保留为图表色（--chart-1，无文字对比问题）；funnel 条改 bg-chart-1 亮青绿避免深底深字

## 分层语义色（2026-06-13，用户选「分层语义」）
- [x] Badge 加 `warning` variant（琥珀 amber-100/amber-800，对比 6.36:1）
- [x] 缺课：`ATTENDANCE_STATUS`(单一来源) + `remedials/pending-tab.tsx`(硬编码) destructive→warning（警示≠错误）
- [x] 保留红：任务失败 danger tone、死锁 banner、删除按钮、99+ 计数红点、各类「已取消」终态
- [x] 验证 verify-semantic-color-dev.mjs：缺课琥珀 6.36:1 + 任务失败仍红 + 请假中性，全绿
- 语义层级：🔴红=错误/失败 ＞ 🟠琥珀=警告/需注意 ＞ 中性=常态；🟡品牌黄=纯装饰（不背语义）
- 注意到但未动（非本轮范围）：CLASS_STATUS「已结课」用 destructive(红) 语义其实欠妥（结课是正常终态），可后续单独评估

## 列表选中态统一（2026-06-13 追加，用户「举一反三」要求）
- 背景：用户反馈 schoolin 学校/班级选中态用的 `bg-accent` 极浅（几乎接近白），看不出哪个被选中。
- 决策：列表单选 ≠ 侧栏主导航，不照搬实底重色；用「明确但克制」三层信号。
- [x] `lib/utils.ts` 加 `SELECTED_ITEM_CLASS` 统一常量：浅青绿底 `bg-accent` + 加粗深青绿字 `font-semibold text-accent-foreground` + 左缘品牌指示竖条（`before:` 伪元素 `bg-primary`，须配 `relative`）
- [x] `schoolin/school-picker.tsx`：选中行套 `SELECTED_ITEM_CLASS` + 计数 Badge 选中时 `variant="default"`（实底点亮）
- [x] `schoolin/class-list.tsx`：同上 + 修 `isUnrecognized` 文字色覆盖选中色（加 `&& !selected`）
- [x] `grade-cascader.tsx`：左列学段（activeGroup）+ 右列年级（value===grade）两处弱 `bg-accent` 改 `SELECTED_ITEM_CLASS`
- [x] 排除项（语义不符，刻意不改）：marketing 筛选 chip（已是 `bg-primary` 实底，本就该强）、payment-dialog 方式卡（点击即跳步，无持久选中态）、复选清单 enroll/import-holidays（已有品牌实底 checkbox 作主信号）、shadcn 基础件 select/dropdown/command/dialog/table（改了全站连锁）
- [x] 验证 `verify-schoolin-selection-dev.mjs`：学校 7.73:1 对比 + 左竖条深青绿 4px + 字重 600 + 徽标实底；班级同款；grade-cascader 实测 active 学段「幼儿园」竖条深青绿+字重 600。全绿

## 下一轮方案：A+B+C 颜色收口 + D 状态色板统一（2026-06-13，用户选「连 D 一起做」）

### 病灶盘点（实测）
- **A 信息提示框 ~8 处**：`bg-blue-50/border-blue-200/text-blue-800` 散落，是真·"信息"语义（转校提示/支付说明/援引卡/未消耗课时）。不能改青绿（否则青绿同时背"品牌"+"信息"二义）。
- **B 可点击外链 ~5 处**：`<a>` 上 `text-blue-600`（合同/发票链接、跳订单、作业附件）。
- **C 装饰图标 ~4 处**：FileText/Smartphone 图标染蓝，无语义。
- **D 裸色状态字典**：多数字典已走 shadcn `variant`（自动跟品牌，不动）；真问题是少数用裸 tailwind 色串的：`class-hours/types.ts` ENTRY_TYPE_MAP、`cancel-log-card` TONE_CLASS、`today-schedule` STATUS_LABEL、`todo-card` TONE_BG/TEXT、`franchise/settlements/dashboard-tab` 三个 COLORS map、`period-transfer-dialog` downgrade。

### 统一语义色板（7 tone — 一次定清，全站复用）
| Tone | 语义 | Badge variant | 软底/前景 |
|---|---|---|---|
| brand | 主操作/品牌强调 | `default`（已有） | bg-primary 深青绿 / 白 |
| neutral | 常态 | `secondary`（已有） | 浅灰 |
| muted | 次要/边框 | `outline`（已有） | — |
| **success** 🆕 | 正向（转入/调增/进行中/已通过） | `success` 🆕 | --success 浅绿 / 深绿字 |
| **warning** | 警告/需注意（缺课/待处理/待开始） | `warning`（改走 token） | --warning 浅琥珀 / 深琥珀字 |
| danger | 错误/失败/退费/取消终态 | `destructive`（已有） | bg-destructive 红 / 白 |
| **info** 🆕 | 信息/系统/购课/提示框（**受控靛蓝，非品牌青绿**） | `info` 🆕 | --info 浅靛蓝 / 深蓝字 |

### 执行步骤（已完成 ✅）
- [x] **1. globals.css 加 6 个语义令牌**（@theme）：success/warning/info 各 bg+foreground，软底+深字，HSL 精确对齐 Tailwind emerald/amber/blue-100&800。
- [x] **2. badge.tsx 加 `success`/`info` variant**，`warning` 从硬编码 amber-100/800 改走 `bg-warning text-warning-foreground` token。
- [x] **3. D 裸色字典改走 token/variant**：ENTRY_TYPE_MAP（info/success/danger/warning/中性）、cancel-log TONE_CLASS、today-schedule（upcoming→info/ongoing→success）、todo-card TONE_BG/TEXT、dashboard-tab 三 map（含 STATUS/ROYALTY 硬编码蓝 hsl→chart-1）、period-transfer 两对 kind、period-transfer-history 补差/退差金额色、homework-editor 上传进度状态文本。
- [x] **4. A 信息框**：建轻量 `<Callout tone>`（只统一 chrome+令牌，不规定内部布局，避免抽象过度）。Callout 用于 6 处（transfer-campus/payment-review/order-item-periods-editor/order-refund banner/cancel-log 撤销框+押金框）；orders/[id]/page Card + order-refund/period-refund 内联文本走 token 直换。
- [x] **5. B 外链**：4 处真外链（franchise×2/settlement/transfer-history）统一 `text-primary`。
- [x] **6. C 图标**：签约页 FileText 主图标 → `text-primary`；第三方支付 Smartphone → `text-muted-foreground`（与子渠道图标一致）。微信 #07C160 / 支付宝 #1677FF SVG 是支付商官方品牌色，刻意保留。
- [x] **7. 验证**：blue-[0-9] 全仓清零（仅余支付商品牌 SVG）；tsc exit 0；重建容器后 `verify-brand-tokens-dev.mjs` 全绿——info 软底偏蓝 rgb(220,235,254)+字饱和靛蓝 rgb(30,63,174)（非青绿）对比 7.30:1、success 绿 6.69:1、warning 琥珀 6.41:1、外链 text-primary=品牌青绿 rgb(27,121,109)；回归 `verify-semantic-color-dev.mjs` 全绿（缺课琥珀 6.41:1/任务失败仍红）。

### Codex stop-time 复审发现的遗漏（已补修）
- **dashboard-tab.tsx「毛收入」面积图**：第一次只改了 `STATUS_COLORS`/`ROYALTY_COLORS` 字典，漏了同文件 recharts `<Area>` 内联的 `hsl(217 91% 60%)`（渐变 stop ×2 + stroke ×1）——正是声称清零的体系外蓝，且就在已改文件里。已改 `hsl(var(--chart-1))`。
- **PDF 服务 `#1d4ed8`**：`report-weekly-pdf.service.ts`(h1/h2 ×2) + `pdf-render.service.ts`(h1 color+border) 周报/导出 PDF 标题蓝，品牌外发文档，已改品牌深青绿 `#1B796D`。
- 教训：grep `blue-[0-9]` 只覆盖 tailwind 类，漏了 hex/hsl/inline chart 形式；复查须同时扫 hex 蓝、高饱和蓝色相 hsl、sky/indigo/cyan/violet 类。

### 刻意保留的"蓝"——支付商品牌色（唯一例外类）
- 微信 `#07C160`（绿）/ 支付宝 `#1677FF`≈`hsl(217 91% 60%)`（蓝）：payment-dialog SVG + 二维码步骤色 + `home-summary.service.ts` 渠道分布饼图 alipay 段。属支付方品牌识别，非装饰用色，全部保留。
- 低饱和 slate 灰（`hsl(210 40% 96%)` 无数据态 / `#64748b` 等 PDF 文字灰）：非蓝，保留。

### 明确不做（避免 182 处连锁）
- 散落的 inline 语义色（已正确编码 red/amber/green 的一次性用法，如删除按钮 text-red-600）**不做地毯式替换**——它们语义已对、视觉已一致，全改风险大收益低。只动"成体系所需"的字典定义与 A/B/C。
- 字体（思源黑体/Nunito）、暗色模式：v1 翻车来源，仍不碰。
