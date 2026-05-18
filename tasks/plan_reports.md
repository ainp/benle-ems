# 报表系统规划（plan_reports.md）

> Phase 1 互动审查文档。生成于 2026-05-17，**用户批准前禁止动业务代码**（CLAUDE.md 5.5）。
> 用户已定调：① 工作台 + 决策报表两层并行 ② 财务/销售/教师/校长全角色覆盖 ③ 全自研 Prisma + shadcn + Recharts ④ CSV/PDF/微信邮件订阅 MVP 全要。

---

## 1. 执行摘要

把报表分成**「工作台」**（高频、实时、可下钻、可操作）+ **「报表中心」**（低频、强对账、可导出、可订阅）两层。MVP 砍掉横向贪心，按 "每角色 1 张工作台 + 1 张核心报表 + 共享周报订阅" 节奏铺，3-4 周一期，分 3 期落到完整覆盖。**MVP 重点不是图表炫，而是口径正确、行级过滤不漏、导出能给到老板的微信里。**

## 2. 业界基线（调研沉淀）

| 维度 | 业界做法 | 我们的对齐 |
|---|---|---|
| 报表数量 | 校管家 60+，校宝精简清晰，小麦最少 | 走"校宝路线"：少而准，每张报表能解释清楚业务 |
| 设计语言 | shadcn/ui + Recharts/Tremor 是 2026 SaaS 标配 | 已用 shadcn，直接用 [shadcn/ui charts](https://ui.shadcn.com/charts) 的 chart-area / chart-bar / chart-pie 模板 |
| 角色个性化 | 校宝/小麦都按角色分工作台 | 路由按角色拆 `/reports/finance` `/sales` `/teaching` `/exec` |
| 核心 KPI | K12 标准：续费率/课消率/到访转化/ARPU/LTV/CAC（参考中金 K12 模型，健康 LTV/CAC>3） | 全部纳入财务+销售矩阵，给出口径定义文档（避免 "续班率定义不统一" 通病） |
| 导出 | 教培微信场景：周报推送 > 网页浏览 | PDF 周报 + 微信模板消息订阅作为 MVP 杀手锏 |

来源：[校宝在线/小麦助教对比](https://www.doit.com.cn/p/431765.html) · [shadcn dashboard 2026](https://thefrontkit.com/blogs/best-shadcn-dashboard-templates-2026) · [中金 K12 经济模型](https://m.zhitongcaijing.com/contentnew/appcontentdetail.html?content_id=415665) · [LTV/CAC 北极星](https://www.woshipm.com/share/6204616.html)

## 3. 数据底座（项目内现状）

数据丰度已经远超现有 233 行报表页能消化的能力。**核心口径已沉淀，不需要重新发明**：

| 口径 | 已实现位置 | 含义 |
|---|---|---|
| 双视角已付款 | `report.service.getDashboardStats` `paidOrderCount` vs `reconciledOrderCount` | 客户视角 (status∈{5,10,20}) vs 财务视角 (∈{10,20})（lessons #127、#130） |
| 在途资金 | 同上 `inFlightOrderCount/Amount` (status=5) | T+1 结算中的钱（lessons #127） |
| 预收入 / 真实收入 / 教材收入 | `class-hour-balance.service` `getDeferredRevenue/getEarnedRevenue/getGoodsRevenue` | 教材首课消时确认 (textbookRevenueRecognized)（lessons #133） |
| Refund 7 类 | `Refund.refundType=0..6` | 0直退/1FIFO/2按期/3整单/4转期差价/5审批拒退/6对账不符（lessons #134、#136） |
| 招新 vs 续费 | `Order.businessType` + `businessTypeOverride*` 审计 | 同 CourseCategory 累计，跨形态享受（lessons #161） |
| 行级过滤 | `lib/data-scope.ts` getDataScope=all/campus/sales/teacher | 报表层必须复用，禁止重新写 where |
| 课时变动审计 | `ClassHourLedger.entryType=ATTENDANCE/REFUND/...` | 趋势/同环比的事实表黄金来源 |

**结论**：报表层是消费层，**禁止再次实现业务口径**——一律调用上述 service。

## 4. 双层架构

```
工作台 (/workbench/[role])        报表中心 (/reports/[domain])
─────────────────────             ─────────────────────
今日 KPI 卡片                    时间维度 picker (今日/本周/本月/学期/自定义/同比/环比)
实时 (Next.js 不缓存)            缓存 60s + 月度物化视图
可点击下钻到记录详情             可导出 CSV/PDF + 订阅
焦点：可执行                     焦点：可对账
```

## 5. 四角色报表矩阵（MVP × Phase 2）

> 标记 **★** = MVP（Phase 1，3-4 周内交付）；**○** = Phase 2；**△** = Phase 3。

### 5.1 财务（路由 `/reports/finance`）

| 报表 | 口径要点 | 数据源 | 期 |
|---|---|---|---|
| 营收日报 | 已对账 vs 在途 vs 预收 vs 真实 vs 教材，分校区 | Order.payTime + status + ClassHourLedger | ★ |
| 月度对账单 | 按 PaymentApp 拆分微信/支付宝/线下/对公；含手续费占位 | Payment.successTime + payMethod | ★ |
| 退款分析 | 按 refundType 7 类 + 退款原因聚类 + 谁审批的 | Refund.refundType + successTime | ★ |
| 在途资金看板 | status=5 单列 + 滞留天数告警 (>3 天红灯) | Order.status=5 + payTime | ★ |
| 收入确认时间线 | 预收→真实的迁移曲线（按月/周）| ClassHourLedger ATTENDANCE 聚合 | ○ |
| 对账异常台账 | reviewStatus=3 + Reconcile* 三出口分流统计 | Payment.reviewStatus + Refund.refundType=6 | ○ |
| 教材收入确认明细 | textbookRevenueRecognized 切片 | OrderItemPeriod | △ |

### 5.2 销售（路由 `/reports/sales`，新增权限 `reports.sales:read`）

| 报表 | 口径要点 | 数据源 | 期 |
|---|---|---|---|
| 我的工作台 | 今日待跟进/今日到访/本月业绩/续费机会 | Lead/FollowUp/Visit + 行级过滤 sales | ★ |
| 线索漏斗 | 8 阶段（含未跟进→已转化），含转化率/流失原因 | Lead.followUpProgress | ★ |
| 销售业绩榜（团队/个人） | 招新 vs 续费拆分；ARPU = sum(payPrice)/distinct(studentId) | Order.businessType + ownerSalesId | ★ |
| 续费率分析 | OR 语义命中（rolling≥40 OR seasonal≥30）| Order.businessType=renew + 历史课时累计 | ○ |
| 到访转化率 | Visit → Order 在 30 天内 | Visit.visitTime + Order.createdAt | ○ |
| 渠道 ROI | 按 sourceChannel × subChannel | Lead.source* + 转化金额 | △ |

### 5.3 教师（路由 `/reports/teaching`，新增权限 `reports.teaching:read`）

| 报表 | 口径要点 | 数据源 | 期 |
|---|---|---|---|
| 我的班级（教师工作台） | 今日点名 / 待批作业 / 学生缺勤红灯 | Attendance + Homework + 行级过滤 teacher | ★ |
| 班级出勤热力图 | 周/月维度，到课 vs 迟到 vs 请假 vs 缺课 | Attendance.status + schedule.classId | ★ |
| 作业批改率 | 按班级/学生切片 | Homework + HomeworkStudent | ★ |
| 课时消耗进度 | OrderItemPeriod 当前期、消耗比、预计结业月 | OrderItemPeriod.consumedHours/periodHours | ○ |
| 学生进度雷达 | 单生：出勤+作业+课消三维 | 同上聚合 | △ |

### 5.4 校区/全公司（路由 `/reports/exec`，新增权限 `reports.exec:read`）

| 报表 | 口径要点 | 数据源 | 期 |
|---|---|---|---|
| 公司大盘（CEO 视图） | 营收/招新/在读学生/课消进度/续费率 6 KPI + 趋势 | 跨服务聚合 | ★ |
| 校区对比矩阵 | 全校区 × KPI 横向表，含同比环比 | 全字段 group by campusId | ★ |
| 学员资产负债表 | 在读学生数 + 预收余额 + 真实负债 | Student + ClassHour | ○ |
| 教师人效 | 上课工时/学生数/续费贡献 | 跨服务 | ○ |
| 经营周报（自动） | 一份 PDF 含上面所有 KPI 的本周快照 | 周日 23:00 cron | ★（与订阅共建） |

## 6. 时间维度规范（避免每张表自己造轮子）

统一组件 `<DateRangePicker>`：预设 `今日/昨日/本周/上周/本月/上月/本学期/本年/自定义`；启用同比/环比 toggle。后端 contract：`{ from: ISO, to: ISO, compare?: "yoy"|"mom"|"wow" }`，每个 service 入参强制接收，避免散在 SQL 各处写 dateFrom/dateTo。

## 7. 共享 UI 组件库（`src/components/reports/`）

`<StatCard>` `<TrendChart>`（折线+对比）`<FunnelChart>`（漏斗）`<HeatmapChart>`（出勤热力）`<DataTable>`（表格+导出钩子）`<CompareTable>`（校区横向）`<ExportMenu>`（CSV/PDF）`<SubscribeMenu>`（订阅）。全部基于 shadcn/ui chart + Recharts，禁止再引第三方图库（已锁 Recharts）。

## 8. 导出 + 订阅子系统

| 子系统 | 方案 | 工程量 |
|---|---|---|
| CSV/Excel | `exceljs` 服务端流式（避免内存炸），行级过滤生效，filename 含时间戳+角色 | 小 |
| PDF | **@react-pdf/renderer**（纯 JS，无需 Chrome；图表用 Recharts → SVG → react-pdf-svg）；不上 Puppeteer 避免容器加 Chrome | 中 |
| 微信订阅 | 复用 `wechat-notification.service` 模板消息；新建 `ReportSubscription` 表（userId/reportKey/cron/lastSentAt）+ cron worker | 中 |
| 邮件订阅 | 同上但走 SMTP；PDF 作附件 | 小 |

幂等性：推送队列 `(userId, reportKey, periodKey)` 唯一约束，避免重复推。

## 9. 性能与缓存

| 策略 | 适用 | 备注 |
|---|---|---|
| 实时查询 | 工作台 KPI | 必须 < 800ms，加复合索引 `(campusId, createdAt)` `(status, payTime)` `(refundType, successTime)` |
| 60s 内存缓存 | 报表中心非导出查询 | Next.js `unstable_cache`，按 `[role, campusId, dateRange]` 维度 |
| 物化视图（每日刷新） | 月度对账、续费率、ARPU/LTV 这类重聚合 | 新增 `report_daily_snapshot` 表，cron 凌晨 1:00 重建 |
| 导出走 worker | CSV/PDF 大数据 | 流式 + 文件落 `/tmp` + 七牛 token 临时直传，避免阻塞 API |

## 10. 权限模型升级（动代码前必须先改）

当前 `reports:read` 只给 3 角色，**销售/教师/财务都没报表权限**。新增：

```
reports.finance:read   → super_admin, campus_admin, finance
reports.sales:read     → super_admin, campus_admin, sales
reports.teaching:read  → super_admin, campus_admin, teacher
reports.exec:read      → super_admin, campus_admin（董事会用 super_admin 账号）
reports.export:write   → super_admin, campus_admin, finance（CSV/PDF 导出权限）
reports.subscribe      → 所有角色对自己订阅
```

老的 `reports:read` 改为 alias = `reports.exec:read`，向后兼容。

## 11. 风险与权衡

- **风险 1**：行级过滤回归。**对策**：所有 service 强制走 `getDataScope(ctx)`，加 e2e 验证脚本（教师不能看其他班、销售不能看其他销售客户）。
- **风险 2**：口径漂移。**对策**：报表层零业务计算，全部委托 `class-hour-balance` / `finance.service`；新建 `docs/reports-glossary.md` 锁定术语。
- **风险 3**：PDF 容器重。**对策**：选 @react-pdf/renderer 而非 Puppeteer，省 Chrome 镜像层。
- **风险 4**：数据量增长后 ClassHourLedger 扫表慢。**对策**：MVP 用实时，Phase 2 引入 daily snapshot。

## 12. 路线图（建议）

- **Phase 1（MVP，~3 周）**：权限拆分 + 共享组件 + 时间组件 + 财务营收日报★ + 财务退款分析★ + 销售工作台★ + 销售业绩榜★ + 教师工作台★ + CEO 大盘★ + 经营周报 PDF★ + CSV 导出★。
- **Phase 2（~3 周）**：续费率/到访转化、班级出勤热力、收入确认时间线、对账异常台账、PDF 订阅 + 微信推送、daily snapshot 物化。
- **Phase 3（~2 周）**：渠道 ROI、教师人效、学员资产负债表、自定义日期对比、报表中心搜索。

## 13. 不做项（避免范围爆炸）

- ❌ 嵌入 Metabase/Superset（用户已选自研路线）
- ❌ Cube.js 语义层（同上）
- ❌ 自定义看板 / 用户拖拽（Phase 3 之后再评估）
- ❌ 实时 WebSocket 推送（轮询 + 缓存够用）
- ❌ 移动端独立报表（小程序的角色工作台已覆盖核心场景）

## 14. 待用户确认问题清单（已收敛于 2026-05-17）

见 §15。

## 15. 用户决策固化（2026-05-17）

| 决策 | 用户选择 | 工程影响 |
|---|---|---|
| MVP 范围 | **加重**：12+ 张报表 + 微信订阅一起做，5-6 周 | Phase 1 = Phase 1 原版 + 原 Phase 2 续费率/出勤热力/收入时间线/订阅 |
| PDF 路线 | **Puppeteer/Playwright 服务端渲染** | Docker 新增 `chromium-claude` 容器（共享 chrome 实例，避免每条 worker 启动一次），镜像层 +250MB；改 §8 |
| 性能架构 | **MVP 直接上 daily snapshot 物化** | 新增 `report_daily_snapshot` 表 + 凌晨 1:00 cron 重建脚本 + 增量回填能力；改 §9 |
| 微信订阅 | **Phase 1 同步交付** | 需业务方先去公众号后台申请模板消息 ID（"周报通知"/"日报通知"两条）；后端新增 `ReportSubscription` + 推送队列 + 失败重试 |

## 16. Phase 1 实施清单（最终版，5-6 周）

按周拆解，每周末提交可演示增量：

- **W1 基础设施**：① 权限拆分（`reports.{finance,sales,teaching,exec,export,subscribe}`）+ 老 `reports:read` alias 兼容 ② 共享组件库骨架（StatCard/TrendChart/FunnelChart/HeatmapChart/CompareTable/DataTable/ExportMenu/SubscribeMenu）③ `<DateRangePicker>` + 时间维度 contract ④ `report_daily_snapshot` schema + migration + 空 cron job 占位 ⑤ Puppeteer 容器接入（`chromium-claude` docker service，端口 20XXX）+ PDF render service skeleton。
- **W2 财务三表**：营收日报 + 月度对账 + 退款分析 + 在途资金看板，全部接入 daily snapshot（昨日及之前走快表 / 今日走实时）+ CSV 导出。
- **W3 销售双表 + 教师工作台**：销售工作台 + 业绩榜 + 续费率 + 到访转化 + 教师我的班级 + 出勤热力。
- **W4 高管视图 + 收入时间线**：CEO 大盘 + 校区对比矩阵 + 收入确认时间线 + 对账异常台账。
- **W5 订阅子系统**：`ReportSubscription` 表 + cron worker + 微信模板消息推送 + 邮件 SMTP + 推送队列幂等 + 失败重试日志页。
- **W6 周报 PDF + 收尾**：CEO 经营周报 PDF 模板（含全部 KPI 截图）+ E2E 验证（角色行级过滤回归 + 物化表口径与实时口径对账 + 微信推送沙箱）+ 部署 prod。

## 17. 实施前的硬阻塞项（需用户/业务方提前准备）

1. **微信模板消息 ID**：需在微信公众平台后台申请 "周报通知" / "日报通知" 两条模板，拿到 templateId 才能在 W5 接入。**建议本周内启动申请**（审核周期 1-3 天）。
2. **Puppeteer 容器端口**：项目铁律端口范围 20000-29999，需分配一个给 `chromium-claude`（建议 20800）。
3. **报表订阅推送时间窗**：周报建议周一 09:00，但海外 VPS UTC+0，业务方需确认是否能接受推送时间设为 UTC 01:00 = 北京 09:00。
4. **业务术语锁定**：续费率、课消率、ARPU 等的精确口径需要业务方书面确认后才能进 `docs/reports-glossary.md`，否则交付后扯皮。
5. **是否所有校区共享同一份"全公司大盘"**：还是按董事/股东分账方式分校区披露？涉及高管权限设计。

## 18. 方向调整记录（2026-05-18）

**W5 微信订阅子系统取消**——微信模板消息审核拒绝（"不支持数据统计、业绩汇总、报表报告类通知；并非用户触发事件后的通知，有骚扰倾向，建议通过服务号订阅通知、小程序订阅消息实现"）。

**最终用户决策**：方案 D — 不做推送，仅保留 W6 PDF 周报手动下载入口。

**Phase 1 最终范围（实际交付）**：
- W1 基础设施 ✅（commit 9eefb14）
- W2 财务报表 ✅（commit 6c7d911）
- W3 销售 + 教师报表 ✅（commit 090a3fd）
- W4 高管报表 ✅（commit a4128e3）
- W6 PDF 周报模板 ✅（commit 39c8387）
- **W5 取消**（订阅子系统）

**未来 Phase 2 可选增量**（用户决定）：
- 邮件订阅（SMTP + PDF 附件）：合规、无平台风险
- 小程序订阅消息（一次性授权）：到达率高但用户每次点；模板申请走"用户主动订阅"场景应能过审
- 站内消息红点（复用 lessons #162 Notification 表）：完全无推送依赖

详见 lesson #164。


