# 任务清单 - 多校区教务管理系统逆向与重构工程

## Phase 1：深度研究与逆向

### 任务 4.1：线索与学生管理
- [x] 使用 Playwright 登录旧系统 `https://ems.beloveddrama.com` ✅ 成功登录
- [x] 导航至 `销售管理` -> `销售线索管理` ✅ URL: /marketing/leads
- [x] 模拟"新增线索"操作，拦截并记录所有 XHR/Fetch 请求 ✅ 已捕获所有 API
- [x] 识别并区分 `学生信息` 与 `销售信息` 的字段定义 ✅ 已在报告中详细区分
- [x] 记录所有字段名、隐藏表单、必填项、状态枚举值 ✅ 186种字典类型已记录
- [x] 产出 `research_leads.md` 研究报告 ✅ 已完成
- [x] 产出 `./output/schema/student_leads.md` 表结构推测文档 ✅ 已完成（含 ER 图）
- [x] 产出核心实体关联 ER 图（Mermaid 格式）✅ 已包含在 schema 文档中
- [x] Git 提交并触发强制审批卡点 ✅ Commit: e95efd9

### 任务 4.2：转化与复杂订单流（等待 4.1 审批后启动）
- [x] 严格按顺序执行 `订单生成` -> `合同生成` -> `报名` 流程 ✅ 已探测完整流程
- [x] 逆向折扣算法与优惠叠加规则 ✅ 四大优惠类型(组合/券/码/调价)+钱包抵扣
- [x] 记录订单与合同的关联 ID 逻辑流转 ✅ trade_order → trade_order_item → trade_order_agreement
- [x] 拦截支付状态轮询/回调接口细节 ✅ supervise监管平台为主, 回调URL: /app-api/trade/order/update-paid
- [x] 产出 `research_finance.md` ✅ 已完成（含9大章节）
- [x] 产出 `./output/schema/trade_order.md` 表结构文档 ✅ 已完成（10张表+ER图+价格计算公式）
- [x] 回溯更新 `student_leads.md` 添加订单关联 ✅ 已更新
- [x] Git 提交并触发强制审批卡点 ✅ Commit: 8b7563d（与4.3合并提交）

### 任务 4.3：教务执行闭环（等待 4.2 审批后启动）
- [x] 严格按顺序执行 `排班` -> `上课` -> `扣课时费` 流程 ✅ 完整闭环
- [x] 挖掘排班冲突检测的 API 逻辑 ✅
- [x] 分析课时余额变化逻辑与退课/请假返还机制 ✅
- [x] 产出 `research_education.md` ✅ 已完成
- [x] 产出 `./output/schema/education.md` ✅ 已完成
- [x] Git 提交并触发强制审批卡点 ✅ Commit: 8b7563d

### 任务 4.4：数据模型推演
- [x] 为所有发现的实体生成规范化的 Schema 文档 ✅ `output/schema/full_schema.md`
- [x] 绘制完整的 ER 图（Mermaid 格式）✅
- [x] Git 提交 ✅ Commit: d6de640

### 任务 4.5：提交《系统深度审计报告》
- [x] 汇总所有研究成果 ✅ `system_audit_report.md`
- [x] 用户审批通过 ✅

### 任务 4.6：Phase 1 二次审查（全面补漏）
- [x] 完成全部审查任务 ✅ `second_pass_audit_report.md`
- [x] Git 提交 ✅ Commit: 41688f6

## Phase 2：架构设计与实现

### 阶段 2.1：项目脚手架与基础设施 ✅ 已完成
- [x] Next.js 15 App Router + TypeScript + Tailwind CSS v4
- [x] Docker Compose (PostgreSQL 16 + Meilisearch 1.11)
- [x] shadcn/ui 组件库 (Button, Input, Label, Card, Select, Dialog, DropdownMenu, Badge, Separator, Avatar, Tabs, Table, Textarea)
- [x] Prisma Schema (~40张表, 10大模块) — 验证通过
- [x] Auth.js (Credentials Provider, JWT 策略)
- [x] 核心库: prisma.ts, auth.ts, money.ts, permissions.ts, api-response.ts
- [x] Dashboard 布局 (侧边栏 + 顶栏 + 校区切换器)
- [x] 10个模块页面路由占位
- [x] 登录页面
- [x] Zod 验证 Schema (lead, student, follow-up, visit, common)
- [x] 种子数据脚本 (角色/校区/用户/课程分类/字典)
- [x] 校区列表 API
- [x] 构建验证通过 (next build ✅)

### 阶段 2.2：线索管理 CRUD + 学生管理 CRUD ✅ 已完成
- [x] 通用 DataTable 组件 + 分页 (data-table.tsx, data-table-pagination.tsx)
- [x] 通用 Form 组件 (form.tsx — shadcn/ui)
- [x] 通用 hooks (use-fetch.ts, use-campus.ts)
- [x] 线索 service 层 (lead.service.ts: CRUD + 搜索 + 分页 + 事务)
- [x] 线索 API Routes (GET/POST /api/leads, GET/PUT/DELETE /api/leads/[id])
- [x] 线索列表页 (DataTable + 搜索筛选 + 跟进阶段过滤)
- [x] 线索创建/编辑弹窗 (React Hook Form + Zod)
- [x] 线索详情页 (/marketing/[id] — 信息卡片 + Tabs)
- [x] 沟通记录 service + API + 列表组件 + 创建弹窗
- [x] 到访管理 service + API + 列表组件 + 创建弹窗
- [x] 学生 service 层 (student.service.ts: CRUD + 搜索 + 详情含7关联)
- [x] 学生 API Routes (GET/POST /api/students, GET/PUT/DELETE /api/students/[id])
- [x] 学生列表页 (DataTable + 搜索 + 创建/编辑弹窗)
- [x] 学生详情页 (7 Tab: 基本信息/线索/课时/订单/考勤/钱包/勋章)
- [x] 构建验证通过 (next build ✅ 23路由)

### 阶段 2.3：订单与课程 ✅ 已完成
- [x] 课程分类/CRUD (course.service.ts + API + products 页面)
- [x] 课程 Zod Schema (course.ts: createCategorySchema, createCourseSchema, createSkuSchema, courseQuerySchema)
- [x] 订单 Zod Schema (order.ts: createOrderSchema, orderQuerySchema, priceCalcSchema)
- [x] 订单 service 层 (order.service.ts: CRUD + 价格计算引擎)
- [x] 价格计算引擎 (4层优惠: 组合优惠→优惠券→优惠码→调价→钱包抵扣)
- [x] 订单 API Routes (GET/POST /api/orders, GET/PUT/DELETE /api/orders/[id])
- [x] 价格预览 API (POST /api/orders/calc-price)
- [x] 确认支付 API (POST /api/orders/[id]/confirm-payment — 自动生成课时+Ledger)
- [x] 订单列表页 (Table + 筛选 + 确认支付/取消操作)
- [x] 订单创建页 (/orders/create — 选学生+课程+优惠码+调价+价格预览)
- [x] 订单详情页 (/orders/[id] — 基础信息+价格摘要+课时账户+订单项+优惠明细)
- [x] 课时 Zod Schema (class-hour.ts: classHourQuerySchema, createAdjustSchema, reviewAdjustSchema, ledgerQuerySchema)
- [x] 课时 service 层 (class-hour.service.ts: 查询+调整+审核+Ledger写入+转课配对)
- [x] 课时 API Routes (GET /api/class-hours, GET /api/class-hours/[id], GET /api/class-hours/[id]/ledger)
- [x] 课时调整 API (POST /api/class-hour-adjusts, POST /api/class-hour-adjusts/[id]/review)
- [x] 课时管理页面 (Table + Ledger日志弹窗 + 调整申请弹窗)
- [x] 构建验证通过 (next build ✅)

### 阶段 2.4：教务管理 ✅ 已完成
- [x] Zod Schema (class.ts: 教室/班级/排课模板/排课/考勤/作业 Schema)
- [x] 教室 Service (classroom.service.ts: CRUD + 关联检查)
- [x] 班级 Service (class.service.ts: CRUD + 教师关联 + 简要列表)
- [x] 排课 Service (schedule.service.ts: 含3维冲突检测 + 批量排课 + 模板生成)
- [x] 考勤 Service (批量点名事务: 考勤记录 + 扣课时 + Ledger写入)
- [x] 作业 Service (创建 + 关联学生 + 学生提交)
- [x] API: classrooms CRUD, classes CRUD, schedules CRUD + batch + attendance, homeworks CRUD
- [x] 班级排课页面 (Tabs: 班级管理 + 教室管理, 含创建/编辑/删除)
- [x] 班级详情页 (/classes/[id]: 基础信息 + 排课列表 + 排课模板 + 新增排课)
- [x] 3维冲突检测: 教师冲突/教室冲突/班级冲突（同日同时段）
- [x] 构建验证通过 (next build ✅ 42路由)

### 阶段 2.5：支付与财务 ✅ 已完成
- [x] Zod Schema (finance.ts: 支付/退款/钱包/支付应用/监管/对账 Schema)
- [x] 财务 Service (finance.service.ts: 支付创建+模拟支付+退款+钱包充值+监管审核+对账)
- [x] 模拟支付流程 (支付成功→更新订单→生成课时→写Ledger→扣钱包)
- [x] API: payments CRUD + simulate, refunds CRUD + confirm, wallets GET/POST
- [x] API: payment-apps GET/POST, supervise-pays GET + review, reconciliations GET
- [x] 财务管理页面 (3 Tab: 支付管理+钱包管理+监管核对)
- [x] 构建验证通过 (next build ✅)

### 阶段 2.6：优惠与合同 ✅ 已完成
- [x] Zod Schema (promotion.ts: 组合优惠/优惠券模板/发放/优惠码批量生成/合同 Schema)
- [x] 优惠 Service (promotion.service.ts: 组合优惠CRUD+优惠券发放+优惠码批量生成+合同管理)
- [x] 优惠码生成 (crypto.randomBytes(4) 8字符HEX + 去重)
- [x] API: combinations CRUD, coupon-templates GET/POST, coupons GET + issue
- [x] API: promotion-codes GET + batch POST, agreements CRUD + sign
- [x] 优惠管理页面 (3 Tab: 组合优惠+优惠券模板+优惠码, 含批量生成弹窗)
- [x] 修复 Prisma JSON 类型兼容 (formDataJson as Prisma.InputJsonValue)
- [x] 构建验证通过 (next build ✅)

### 阶段 2.7：高级功能与迁移 ✅ 已完成
- [x] 数据报表 Service (report.service.ts: 概览统计+线索漏斗+订单分布+考勤分布)
- [x] 报表 API (GET /api/reports)
- [x] 报表页面 (12指标卡片 + 3详细数据表格: 线索漏斗/订单状态/考勤统计)
- [x] 系统设置 Service (settings.service.ts: 校区/用户/角色/字典 CRUD)
- [x] 设置 API (users GET/POST, roles GET, dictionaries GET, campuses POST)
- [x] 设置页面 (4 Tab: 校区+用户+角色+字典, 含新增弹窗)
- [x] Dockerfile (多阶段构建: deps→builder→runner, standalone 输出)
- [x] docker-compose.prod.yml (PostgreSQL+Meilisearch+App, 仅绑定 127.0.0.1)
- [x] deploy.sh (build/up/down/restart/migrate/logs/status/deploy 命令)
- [x] .dockerignore + .env.example 更新
- [x] next.config.ts 启用 standalone 输出
- [x] 旧数据迁移脚本 10 个 (scripts/migrate-legacy/)
  - utils.ts: 通用工具(金额转换/时间转换/分批处理/ID映射)
  - 01_system: Campus/User/Role/Dictionary
  - 02_students: Student/StudentDetail/StudentFace/MemberUser
  - 03_leads: Lead/FollowUp/Visit
  - 04_products: CourseCategory/Course/CourseSku
  - 05_orders: Order/OrderItem/Agreement (含金额符号统一)
  - 06_payments: Payment/Refund/PaymentApp/Wallet
  - 07_class_hours: ClassHour/ClassHourAdjust + Ledger 重建(含对账修正)
  - 08_classes: Classroom/Class/Schedule/Attendance/Homework (含时间格式转换)
  - 09_promotions: Combination/CouponTemplate/PromotionCode (含元→分转换)
  - 10_finance: SupervisePay/ReconciliationRecord
  - run-all.sh: 全量执行入口
- [x] tsconfig.json 排除 scripts 目录
- [x] 构建验证通过 (next build ✅)

### 阶段 3：测试 ✅ 已完成
- [x] Vitest 配置 (vitest.config.ts + package.json scripts)
- [x] 单元测试 7 个文件，112 个测试全部通过:
  - money.test.ts: 金额格式化(分↔元、legacyToFen、浮点精度)
  - api-response.test.ts: 分页解析+校区隔离
  - schemas.test.ts: Zod Schema 验证(分页/金额/手机号/订单/排课/优惠码)
  - migrate-utils.test.ts: 迁移工具(金额转换/时间转换/deleted转换/调整类型映射)
  - conflict-detection.test.ts: 排课3维冲突检测(时间重叠+教师+教室+班级+已取消跳过+编辑排除)
  - class-hour-ledger.test.ts: 课时Ledger一致性(恒等式校验+转课守恒+FIFO+完整生命周期)
  - price-calculation.test.ts: 价格计算引擎(4层串联优惠+钱包抵扣+边界保护)
- [x] 构建验证通过 (next build ✅)

### 阶段 4：集成服务 ✅ 已完成
- [x] Meilisearch 全文搜索集成
  - meilisearch.ts: 客户端单例 + 索引常量 (STUDENTS/LEADS/ORDERS)
  - search.service.ts: 索引初始化 + 全量同步 + 全局跨索引搜索 + 单条增量更新
  - API: GET /api/search?q=&campusId=, POST /api/search/sync
  - global-search.tsx: 全局搜索下拉组件(防抖+分类结果)
  - Lead 通过 student 关联获取 name/mobile
- [x] Cloudflare R2 文件上传集成
  - r2.ts: S3Client (Cloudflare R2 兼容)
  - upload.service.ts: 直传 + 预签名URL + 删除, 10MB限制
  - API: POST /api/upload (FormData 直传 或 JSON 预签名)
- [x] 构建验证通过 (next build ✅, 112 tests ✅)

---

## 待办：下一步工作

### 阶段 4.5：本地开发环境 + 生产环境部署 ✅ 已完成
- [x] docker-compose.dev.yml（postgres-claude:20432 + meilisearch-claude:20700 + tunnel-claude）
- [x] docker-compose.prod.yml 重写（-claude 命名 + 21xxx 端口 + memory limits）
- [x] 删除旧 docker-compose.yml
- [x] Dockerfile 修改（npm ci 含 devDeps + wget 健康检查）
- [x] /api/health 健康检查端点
- [x] 环境变量拆分（.env.development + .env.production 模板）
- [x] deploy.sh 重写（./deploy.sh [dev|prod] {命令}）
- [x] .gitignore + .dockerignore 更新
- [x] INSTRUCTIONS.md 追加部署章节（8-11节）
- [x] tasks/todo.md 更新

### 阶段 4.6：RBAC 权限管理落地 ✅ 已完成
- [x] Schema: 新增 UserCampus 多对多关联表，User/Campus 关联修改
- [x] Auth: authorize/jwt/session callback 携带 roles + campusIds
- [x] next-auth.d.ts: Session/JWT 类型扩展
- [x] with-auth.ts: API 权限包装器（函数重载支持有/无动态路由参数）
- [x] permissions.ts: 补充 reports:read, agreements:read/write
- [x] 56 个 API 路由文件套 withAuth() 权限包装器
- [x] use-auth.ts: 前端权限 Hook (can/hasCampusAccess)
- [x] sidebar.tsx: 菜单权限过滤 + 真实用户名显示
- [x] campus-switcher.tsx: 使用 ?simple=true 由后端按权限过滤
- [x] header.tsx: 显示真实用户名
- [x] layout.tsx: 包裹 SessionProvider
- [x] settings page: 用户管理增强（username/password/角色多选/校区多选/编辑）
- [x] settings.service.ts: createUser/updateUser 支持 password + campusIds
- [x] seed.ts: 同步写入 UserCampus 关联
- [x] checkbox.tsx: 新增 shadcn Checkbox 组件
- [x] 迁移文件生成 + 数据库重置 + 种子数据验证（24 条 UserCampus）
- [x] 构建验证通过 (next build ✅)

### 阶段 4.7：权限细化 + 用户/校区管理增强 ✅ 已完成
- [x] useMutation React 18 Strict Mode bug 修复（mountedRef 未重置导致所有 mutation 返回 null）
- [x] 用户管理：新增删除功能（AlertDialog 确认 + 软删除 + RBAC 权限控制）
- [x] 用户管理：状态列改为乒乓按钮（启用/停用直接切换，不能停用自己）
- [x] 用户停用立即生效（jwt callback 每次请求校验用户状态，停用/删除用户立即踢下线）
- [x] 校区管理：状态列改为乒乓按钮
- [x] 校区管理：新增操作列（编辑 + 删除），编辑弹窗回填数据
- [x] 校区管理：新增/编辑表单增加联系人、联系电话字段
- [x] 校区管理 API：新增 PUT（更新）和 DELETE（软删除）handler
- [x] 校区管理 Tab 仅超级管理员可见
- [x] 用户管理 Tab 仅超级管理员和校区管理员可见
- [x] 角色排序调整：前台(sort:4) ↔ 财务(sort:5)，全局统一为 超管→校区管→课程顾问→教师→前台→财务
- [x] 权限细化：settings:write 扩展为 [super_admin, campus_admin]
- [x] campus_admin 用户管理限制：
  - 只能看到自己管辖校区的用户（API 层 campusIds 过滤）
  - 只能管理 sales/teacher/receptionist 角色的用户
  - 不能管理 super_admin/campus_admin/finance 角色的用户
  - 角色选择器只显示可分配角色，校区选择器只显示管辖校区
  - 无权编辑的用户：状态显示为静态 Badge，编辑/删除按钮隐藏
- [x] API 后端权限校验（users route handlePost/handlePut/handleDelete 全部增加 campus_admin 角色+校区范围校验）
- [x] service 层 queryUsers 支持 campusIds 多校区过滤
- [x] seed.ts + 数据库角色 sort 值更新
- [x] permissions.ts ROLES 常量顺序调整

### 阶段 5：生产就绪
- [ ] Logto 认证集成（替换 Auth.js Credentials → Logto OIDC，生产微信登录）
- [ ] Sentry 错误追踪（SDK 集成 + 源码映射 + Tunnel 代理）
- [ ] Umami 网站统计（嵌入脚本 + 自定义事件埋点）
- [x] Playwright E2E 测试 ✅
  - playwright.config.ts: Chromium, webServer 自动启动, storageState 认证复用
  - auth.setup.ts: 登录并持久化认证状态
  - 01-login.spec.ts: 登录流程(页面展示/错误提示/成功跳转) — 3 测试
  - 02-leads.spec.ts: 线索管理(加载/搜索/新增线索完整流程) — 4 测试
  - 03-students.spec.ts: 学生管理(加载/新增/搜索/查看详情) — 4 测试
  - 04-orders.spec.ts: 订单管理(列表/筛选器/创建页跳转/表单元素) — 4 测试
  - 05-classes.spec.ts: 班级排课(Tab切换/新增教室/新增班级弹窗) — 5 测试
  - 06-class-hours.spec.ts: 课时管理(加载/筛选器) — 2 测试
  - 07-finance.spec.ts: 财务管理(Tab切换/钱包充值弹窗/监管核对) — 4 测试
  - 08-reports-settings.spec.ts: 报表+设置(页面加载/Tab切换) — 3 测试
  - 09-navigation.spec.ts: 导航(10个路由全部可访问/布局验证) — 2 测试
  - npm scripts: test:e2e, test:e2e:ui, test:e2e:headed
- [x] Playwright A/B 双轨对比验证 ✅
  - ab.setup.ts: 旧系统登录(API优先+UI回退) + 认证状态持久化
  - helpers/: legacy-auth(登录), legacy-nav(导航), screenshot(截图+manifest), legacy-selectors(ElementPlus选择器), report-generator(HTML报告)
  - 01-dashboard.ab.spec.ts: 首页对比(1测试)
  - 02-leads.ab.spec.ts: 线索管理对比(列表+表单+新增, 3测试)
  - 03-students.ab.spec.ts: 学生管理对比(列表+详情, 2测试)
  - global-teardown.ts: manifest→HTML对比报告(base64内嵌截图, 左右布局)
  - 8/8 测试全部通过, 7组截图对比, 2MB HTML报告
  - npm scripts: test:e2e:ab
- [x] 性能优化 ✅
  - next.config.ts: poweredByHeader=false, compress=true, R2 remotePatterns
  - layout.tsx: Viewport 导出, metadata.title.template, robots noindex
  - middleware.ts: X-Content-Type-Options/X-Frame-Options/Referrer-Policy 安全头
  - marketing/page.tsx: window.location → router.push (避免全页刷新)
  - marketing/page.tsx + students/page.tsx: Dialog 组件 next/dynamic 懒加载 (students -35% JS)
  - use-fetch.ts: AbortController 超时控制(15s) + 请求竞态取消 + 组件卸载清理
  - api-response.ts: 统一 Cache-Control: private, no-cache, no-store 头
- [ ] 旧数据迁移执行与验证
- [x] 系统使用手册 ✅ `docs/user-manual.md` (完整手册: 系统概述+超管指南+5角色操作指南+附录)

### 阶段 4.8：分页修复 + 校区数据扩充 ✅ 已完成
- [x] 分页"下一页"按钮末页禁用修复（8处）
  - settings/page.tsx: 用户管理 + 字典管理（2处）
  - promotions/page.tsx: 组合优惠 + 优惠券模板 + 优惠码（3处）
  - finance/page.tsx: 支付记录 + 钱包 + 监管核对（3处）
  - 每处修复：添加 `disabled={page >= Math.ceil(total / 20)}` + 页码显示 `{page} / {totalPages}`
  - 已正确的页面（无需修改）：orders, classes, classes/[id], class-hours, marketing(DataTable), students(DataTable)
- [x] 校区种子数据扩充至 50 个（覆盖东莞/深圳/广州/佛山四城）
  - 关联用户自动扩展：50 销售 + 100 教师 + 350 教室

### 阶段 4.9：凭证修改安全机制 ✅ 已完成
- [x] Schema: User 新增 `credentialVersion Int @default(0)` 字段
- [x] Service: updateUser 中检测 username/password 变更时 `credentialVersion` 自增
- [x] API: handlePut 拦截 admin 账号登录名修改（返回 403）
- [x] Auth: jwt callback DB 校验中比对 credentialVersion，不一致则标记 disabled 强制登出
- [x] Auth: authorize 时将 credentialVersion 写入 JWT token
- [x] 前端: 编辑 admin 用户时登录名字段 disabled（灰色不可编辑）
- [x] 前端: 编辑用户时登录名字段可见可编辑（admin 除外）
- [x] 规则总结:
  - admin 账号：仅可修改密码，登录名锁死（前端+后端双重保护）
  - 修改登录名或密码后，目标用户最迟 60 秒内被踢下线重新登录
  - 多设备登录同时失效（credentialVersion 全局生效）
  - 修改昵称/手机号等非凭证字段不影响登录状态
- [x] 被重置密码后强制改密机制
  - Schema: User 新增 `mustChangePassword Boolean @default(false)`
  - Service: 他人重置密码时自动设 `mustChangePassword=true`（admin 除外）
  - Auth: session 携带 mustChangePassword 标记
  - API: `POST /api/auth/change-password`（密码规则：6位+字母+数字，两次确认）
  - 新页面: `/change-password`（独立于 Dashboard 布局，无法跳过）
  - PasswordGuard 组件: Dashboard layout 中拦截，mustChangePassword 时强制跳转改密页
  - 改密成功后 `mustChangePassword=false` + `credentialVersion++`，自动跳转登录页

### 阶段 4.10：角色数据行级过滤 + 前台权限扩展 ✅ 已完成
- [x] 新建 `src/lib/data-scope.ts`：`getDataScope()` 根据角色返回 all/campus/sales/teacher
- [x] `permissions.ts`：receptionist 权限扩展（16 处添加，除 settings:read/write 外等同 campus_admin）
- [x] Schema 修改：student +salesUserId / order +sellerId / class +teacherUserId
- [x] Service 修改（5 文件）：
  - student.service.ts: WHERE +`lead: { salesUserId }`
  - order.service.ts: WHERE +`sellerId`
  - class.service.ts: WHERE +`teachers: { some: { userId } }`
  - follow-up.service.ts: WHERE +`createdById`
  - visit.service.ts: WHERE +`createdById`
- [x] API Route 修改（7 文件）：leads/students/orders/follow-ups/visits → sales 过滤；classes/schedules → teacher 过滤
- [x] 不改动模块：courses/categories/skus（校区级可读）、class-hours（关联太深）、promotions（校区级可读）
- [x] TypeScript 编译通过（零错误）
- [x] RBAC 回归测试 24/24 通过
- [x] 全量 E2E 测试 64/65 通过（仅 perf-check 失败，与本次改动无关）

## 学生信息增强：学校管理 + 年级级联 + 班级 + 住宅小区

- [x] Step 1: Prisma Schema + Migration（School 模型、StudentDetail 重构）
- [x] Step 2: Backend（school schema + service + API route）
- [x] Step 3: 前端组件（popover/command/GradeCascader/ResidentialCombobox/SchoolSelect）
- [x] Step 4: 设置页改造（SchoolsTab + 侧边栏权限放开 + Tab 权限调整）
- [x] Step 5: 学生表单改造（学校信息区域 + 编辑回填）
- [x] Step 6: 学生详情页更新（显示新字段）
- [x] Step 7: 年级自动升级脚本（cron-grade-promotion.ts）
- [x] Step 8: 验证（tsc ✓ | RBAC 24/24 ✓ | E2E 64/65 ✓）

## 功能优化与增强

### 钱包功能移除 ✅ 已完成
- [x] 全栈移除钱包相关功能（Wallet 模型保留但代码层清除）
- [x] 订单创建页移除钱包抵扣逻辑
- [x] 价格计算引擎移除钱包抵扣层
- [x] 财务页面移除钱包管理 Tab
- [x] 学生详情页移除钱包 Tab
- [x] E2E 测试更新（63/63 通过）

### 课程分类树形选择器 ✅ 已完成
- [x] 课程创建/编辑弹窗中分类下拉改为树形结构（父分类加粗、子分类缩进+└前缀）

### 教材自动添加 ✅ 已完成
- [x] 订单创建页：选择课程 SKU 后按 `Math.floor(totalPeriod / 40)` 自动计算教材数量
- [x] 自动查找 categoryType="material" 的商品
- [x] 添加/移除课程项时自动更新教材数量

### 学校管理重构：SchoolDict 统一数据源 + CampusSchool ✅ 已完成
- [x] Step 1: Prisma Schema 变更（删除 School → 新增 CampusSchool + SchoolDict 唯一约束 + Campus.city 必填）
- [x] Migration: 20260315100000_school_to_campus_school（清除旧数据 + Campus.city 回填）
- [x] Step 2: Backend（school.ts schema 重写 + CampusSchool service + campus-schools API + school-dicts import API + CSV 模板下载）
- [x] Step 3: 前端（SchoolsTab → CampusSchool 管理 + SchoolDictSection 增加导入 + CampusesTab city 必填 + SchoolSelect 重写 + student 表单/详情页适配）
- [x] Step 4: 删除旧文件（schools/route.ts + import-school-dict.ts）
- [x] TypeScript 零错误验证

### 微信集成准备 ✅ 已完成
- [x] 架构规划: 服务号(推送通知) + 小程序(业务功能)
- [x] 环境变量模板: .env.development + .env.production 添加微信/支付凭证占位

### 容器部署修复 ✅ 已完成
- [x] standalone 模式修复: `next start` → `node .next/standalone/server.js`
- [x] 静态文件复制: `cp -r public .next/standalone/ && cp -r .next/static .next/standalone/.next/`
- [x] docker-compose.dev.yml command 更新

### 微信服务号推送 + 小程序审批 ✅ 已完成
- [x] Step 1: Schema 变更 — User 新增 wechatUnionId/wechatMpOpenId/wechatMiniOpenId + WechatNotification 模型
- [x] Step 2: 微信基础库 `src/lib/wechat.ts` — access_token 缓存 + 模板消息 + 带参二维码 + code2Session + 签名验证
- [x] Step 3: 服务号回调 + 扫码绑定 — callback/route.ts + wechat-bind.service.ts + bind-qrcode/unbind/bind-status API
- [x] Step 4: 审批通知推送 — wechat-notification.service.ts + order-crud/order-approval 触发点
- [x] Step 5: Web 端 — 用户列表微信列 + 编辑弹窗绑定二维码/解绑
- [x] Step 6: 小程序认证 — mini-auth.ts JWT + login/binduser/approvals API
- [x] Step 7: Taro 小程序 — ems-mini/ (login/approval-list/approval-detail/mine)
- [x] TypeScript 零错误 + 单元测试 111/111 通过

### Phase B：审批阻塞订单流转 ✅ 已完成
- [x] Service: `confirmPayment()` 新增 approvalStatus 检查（待审批/已拒绝阻止支付）
- [x] Service: `createPaymentForOrder()` 新增 approvalStatus 检查
- [x] Service: `simulatePaymentSuccess()` 新增 approvalStatus 检查
- [x] Service: `cancelOrder()` 新增 approvalStatus 检查（待审批时禁止取消）
- [x] UI: 订单详情页 — 待审批显示提示 Badge，隐藏支付/取消按钮
- [x] UI: 订单列表页 — 待审批/拒绝时隐藏操作按钮 + 状态列显示审批 Badge
- [x] E2E: 新增审批阻塞测试（详情页 UI + API 错误返回）
- [x] TypeScript 零错误 + E2E 74 passed 0 failed

### Phase C：审批拒绝后编辑重提交 ✅ 已完成
- [x] Schema: 新增 `resubmitOrderSchema`（discountPolicyIds + discountPolicyAmounts + remark）
- [x] Service: `resubmitOrder()` — 校验 status=0/approvalStatus=3 → 重算价格 → 更新订单+订单项 → 替换 OrderDiscount/DiscountLog → 删除旧审批/创建新审批 → 微信通知
- [x] API: `PUT /api/orders/[id]` 新增 `_action: "resubmit"` 分支
- [x] API: `POST /api/orders/[id]/calc-resubmit` — 基于现有订单项+新策略重算价格预览
- [x] UI: 订单详情页 `ResubmitDialog` — 订单项只读 + 优惠政策选择 + 价格预览 + 提交
- [x] UI: approvalStatus===3 时显示"编辑重提交"按钮
- [x] Service: `getOrderById` 查询增加 `discountPolicyId` 字段返回
- [x] E2E: 新增重提交 UI + API 测试
- [x] 全流程验证：创建→拒绝→calc-resubmit→resubmit→approvalStatus回到1
- [x] TypeScript 零错误 + E2E 74 passed 0 failed

### Phase D：课时退款审批流 ✅ 已完成
- [x] Schema: `Refund` 扩展 `refundType/studentId/courseId/campusId/refundPeriods/plan/approvalStatus/approverId/approvedAt/approveComment/operatorId`（paymentId 改为可选）
- [x] Service: `previewClassHourRefund` / `createClassHourRefundRequest`（冻结 FIFO plan 快照）/ `approveClassHourRefund`（按快照执行扣减 + REFUND Ledger）/ `rejectClassHourRefund` / `queryClassHourRefunds`
- [x] API: `POST /api/refunds/class-hour` 预览 + `?submit=1` 创建（classes:write），`PATCH /api/refunds/[id]?action=approve|reject`（finance:write）
- [x] UI ①: 学生课时 Tab 汇总卡「退课」按钮 + 预览/提交弹窗
- [x] UI ②: 财务管理「退款审批」Tab + 审批弹窗（查看 FIFO 计划 + 通过/拒绝）
- [x] UI ③: 订单详情页只读「退款记录」卡（按 classHourId 交集汇总本订单涉及课时/金额）
- [x] Balance Service 集成：`calculateRefund`（FIFO createdAt asc）+ `executeRefund`（冻结计划扣减）
- [x] tsc --noEmit 零错误 + 容器重启 Ready

### Phase E：PC 端音视频压缩上传（方案 D 混合策略）✅ 已完成
- [x] `src/lib/compress-audio.ts` — lamejs 音频压缩（Web Audio API 解码 + MP3 64kbps mono 22050Hz 编码）
- [x] `src/lib/compress-video.ts` — FFmpeg.wasm 视频压缩（懒加载，720p MP4 CRF28 + AAC 64kbps）
- [x] `src/types/lamejs.d.ts` — lamejs TypeScript 类型声明
- [x] `src/lib/upload.ts` — smartUpload 集成压缩策略 D：音频>2MB 压缩，视频>10MB 压缩（需 SharedArrayBuffer），其余直传
- [x] `src/components/homework/homework-editor.tsx` — 进度条两阶段显示（"压缩中" + "上传中"），UploadTask 增加 stage 字段
- [x] 依赖安装：lamejs@1.2.1, @ffmpeg/ffmpeg@0.12.15, @ffmpeg/util@0.12.2
- [x] tsc --noEmit 零错误 + 容器重启 Ready + Playwright 验证音频/视频上传通过

### TODO：R2 孤立文件定时清理（后续迭代）
- 现状：删除作业（软删除）或编辑作业移除媒体时，R2 上的文件不会被删除，会产生孤立文件
- 待做：
  - 定时任务（cron）扫描 R2 中 `homework/` 前缀下的所有文件
  - 对比 `HomeworkAttachment` 表中的 `fileKey`，找出无引用的孤立文件
  - 孤立文件保留 30 天宽限期后自动删除（防止误删）
  - 可选：R2 Lifecycle Rules 自动清理未完成的 multipart upload（7 天）
  - 考虑日志记录和告警

### 学生重名校验 + Toast 位置 + 学生转校区 + 生产种子合并 ✅ 已完成 (2026-04-30)
- [x] 同校区学生重名校验：`findDuplicateStudentInCampus` + `createStudent`/`updateStudent`/`createLead`/`updateLead`
- [x] Toast 位置: `top-right` → `top-center`（含 closeButton/expand/字号优化）
- [x] 新增 `StudentCampusTransfer` 审计模型 + Migration `20260430000000`
- [x] 转校区 service: `previewTransferCampus` / `transferStudentCampus`（同名拦截 + 改名 + 未完成订单/课时强提示 + 同步 Lead.campusId/清空 salesUserId/清空 StudentDetail.campusSchoolId + 写审计）
- [x] 转校区 API: `GET/POST /api/students/[id]/transfer-campus`（仅 super_admin/campus_admin，campus_admin 跨校区需双校区权限）
- [x] 学生详情页转校区按钮 + `transfer-campus-dialog.tsx`（同名提示+输入新姓名 / 未完成订单提示+确认勾选 / 备注）
- [x] 扩充 `seed-prod.cjs`：6 角色 + admin（已存在跳过密码）+ class_level 字典 12 条 + 优惠政策 7 条（全幂等）
- [x] `deploy.sh`: ssh-deploy 末尾追加 `seed-prod.cjs` 幂等同步
- [x] 部署验证：生产 12 条 class_level + 7 条 discount_policies 全部就位
- [x] 端到端验证：创建同名→拦截 / 转校区预检命中同名 / 不传 newName 拦截 / 改名转入成功 / Toast 位置 top-center 确认

### 课程状态 toggle + 紧凑价格展示 ✅ 已完成 (2026-05-01)
- courses-list-section：状态 Badge 改为乒乓按钮（上架↔下架），含二次确认 + 影响说明
- courses-list-section：SKU 价格紧凑显示按双档/单档分支（¥A/¥B / ¥A（仅标准档）/ ¥B（仅优惠档）/ —（未配置））
- /api/courses?simple=true：从 successDict 改为 success（去掉 5min 缓存），避免 toggle 后订单创建端仍显示下架课程
- 端到端验证：上架/下架 toggle → 订单创建 SKU 列表实时变化 ✓
- 后端 / schema 已就绪（getAllCoursesSimple 早就过滤 status=1，updateCourse 已支持 status）
- lessons.md #95 新增：加 toggle 前必须把对应 simple API 的 successDict 改回 success

### SKU 可售校区双层设计（按档位 + 精准白名单）✅ 已完成 (2026-05-01)
- Schema 改动：`CourseSku.price` Int → Int?；`CourseSku.priceB` 已是 Int?；新增 `availableCampusIds Json?`；`CourseSkuPeriodTemplate.tuition` Int → Int?；`textbookPrice` 也 nullable
- Migration `20260501000000_sku_optional_pricing` ALTER COLUMN DROP NOT NULL
- Zod schema：`applySkuRules` 共用 refine（至少一档非空 + 启用档位时期金额必填）
- order-price-builders 按校区档位选档：选到 null 报错「未配置 X 档价格」；白名单非空时校验 campusId 命中
- 订单创建页 SKU 列表 `isSkuAvailable(sku, priceTier, campusId)` 过滤；不可售 SKU 不显示
- sku-form-sheet UI：标准价/优惠价均改为非必填（双向 placeholder「留空表示 X 档校区不销售」）；启用/禁用联动期学费输入；底部加「可售校区」多选（默认空 = 按价格档位推导）
- courses-sku-dialog/courses-list-section：null 价显示「—」
- 端到端验证（生产）4/4：仅优惠档 SKU 创建、标准档下单拦截、优惠档下单成功且期金额 ¥9900、白名单仅含 A 校区 → B 校区下单拦截、A 校区下单成功

### 转校区强制指定新校区课程顾问（sales）✅ 已完成 (2026-04-30)
- 之前设计是"清空 Lead.salesUserId 让新校区接手"，结果学生转入后无主，新校区销售看不到
- 改为：弹窗加「新校区课程顾问」必填下拉，选项按目标校区过滤（`/api/users?simple=true&roleCode=sales&campusId=xxx`）
- 后端 transferStudentCampus 接收 `newSalesUserId`：校验 user 必须属于目标校区且为 sales 角色，写入 Lead.salesUserId（无 lead 则补建）
- 端到端验证：缺字段拦截、错校区 sales 拦截、正常流程成功并正确写入 Lead.salesUserId

### Bug 修复：seed-prod.cjs 不再覆盖用户修改的角色名/字典 ✅ 已修复 (2026-04-30)
- 根因：扩充 seed-prod.cjs 时 `prisma.role.upsert({ update: { name, description, sort } })` 每次部署都把用户改过的角色名覆盖回硬编码默认值
- 修复：`seedRoles` 和 `seedClassLevels` 改为"已存在就跳过"（findUnique → 存在则 continue），仅在数据库缺失时才插入默认值
- 部署日志可见：`✅ 角色: 新增 0，已存在保留 6` 而非旧版的"幂等同步"覆盖
- Playwright 验证：改名→重跑 seed-prod.cjs→名字保留 ✓
- lessons.md 已新增铁律 #93：「生产 seed 函数永远不能 update 已有数据，只能 insert」

### CourseSku 排序 + 移除多余横幅 ✅ 已完成 (2026-04-30)
- [x] 删除 sku-form-sheet 顶部蓝色"价格档位说明"横幅（顶部 label/汇总区已说明）
- [x] CourseSku 增加 `sort Int @default(0)` 字段，新建 migration `20260430130000_course_sku_sort`
- [x] zod schema/service 透传 sort，列表排序改为 `[sort asc, period asc]`（旧数据 sort=0 自动按 period 升序）
- [x] sku-form-sheet 顶行布局调整为 4 列：规格名称 / 排序 / 标准价 / 优惠价
- [x] 规格列表 Sheet 新增「排序」列展示
- [x] 生产端到端验证：3 个不同 sort 值的 SKU 按预期顺序返回；修改 sort 后顺序立即变化

### 课程规格双档学费/教材金额（按校区档位分摊）✅ 已完成 (2026-04-30)
- [x] Schema：CourseSkuPeriodTemplate 加 `tuitionB`/`textbookPriceB`（nullable，旧数据 fallback 标准档）
- [x] Migration `20260430120000_period_template_tier_b`
- [x] Zod schema + course-spu.service 透传新字段
- [x] order-price-builders 按 `student.campus.priceTier` 选学费/教材档位
- [x] sku-form-sheet UI：双档说明横幅 + 顶部价格 label 标注「标准档校区/优惠档校区实付」+ 期表格双档学费/双档教材金额 + 双档汇总对账（不一致软提示）+ 滚动模式新增期二次确认
- [x] /api/skus/missing-tier-b 检测接口 + courses-tab MissingTierBBanner 黄色横幅引导补填
- [x] 生产端到端验证：印象城（标准档）下单 tuitionOriginal=¥3698 / 斗门井岸（优惠档）下单 tuitionOriginal=¥2998 ✓

### 错误提示统一：useMutation 失败自动展示后端 message ✅ 已完成 (2026-04-30)
- [x] `src/hooks/use-fetch.ts` 的 `mutate`：失败时自动 `toast.error(json.error?.message ?? "操作失败")`，网络错误自动 toast "网络请求失败，请检查网络后重试"
- [x] 批量清理历史 fallback toast.error 写死文案 ~25 处（settings/students/marketing/orders/finance/classes/remedials/class-hours 全覆盖）
- [x] 部署生产 + Playwright 端到端验证：编辑学生改重名 → toast 显示「该校区已存在同名学生「XXX」（手机号 XXX），请核对后再操作」具体提示

### TODO：线上退款接入（后续迭代）
- 现状：审批通过后仅记账（Refund.status=0，Ledger 已写入 REFUND 条目扣减课时），未发起真实资金退款
- 待做：Refund.status 流转（0=仅记账 → 10=已打款）、对接微信/支付宝退款 API（使用原 payment.no）、退款成功回调更新 status/successTime、失败重试、与 Payment 已退金额联动
- 入口：`confirmRefund` 已支持手动标记，需在 UI 加操作 + 接入 SDK
