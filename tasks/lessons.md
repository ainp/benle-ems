# 经验与教训沉淀

> 此文件记录在逆向工程和重构过程中踩过的坑和学到的经验教训。
> 每次开启新会话或进入新任务前，必须首先阅读此文件。

## 通用规则
- 在摸清数据模型和逻辑前，绝对禁止编写任何新系统的重构代码
- 所有发现必须写入本地 Markdown 文件，严禁仅在聊天框口头总结
- 每完成一个子模块必须暂停并等待用户审批

## ⭐ 旧系统核心设计原则（用户确认）
- **渐进式数据补全**：旧系统的数据库/表单设计遵循"用到再补充"的原则。学生基础信息、关联校区信息以及后续的所有表单信息，都是随着业务逻辑流的推进（线索→跟进→到访→订单→合同→报名→排班→上课→扣费）逐步补充完善的
- **回溯更新义务**：在后续阶段（4.2 订单流、4.3 教务闭环等）探索中，如果发现了新的字段、枚举值、表关联等信息元素，**必须立即回溯更新**前面阶段的研究文档（`research_leads.md`、`output/schema/student_leads.md` 等）
- **文档是活的**：Phase 1 的所有研究文档不是一次性产出物，而是随着探测深入持续演进的"活文档"

## 探测旧系统注意事项

### 系统架构发现
- **前端框架**：Vue 3 + Element Plus（基于芋道源码 yudao-cloud 二次开发）
- **API 基础路径**：`https://api.beloveddrama.com/admin-api/`
- **认证方式**：多租户(tenant-id: 1) + Bearer Token
- **前端 URL**：`https://ems.beloveddrama.com`
- **字典数据一次性加载**：系统启动时通过 `/system/dict-data/list-all-simple` 加载全部 186 种字典类型，数据量极大

### Playwright 探测经验
1. **登录时不需要手动处理验证码**：系统有 blockPuzzle 滑块验证码，但 Playwright 自动化时似乎被跳过了
2. **Element Plus 弹窗遮挡问题**：在弹窗打开状态下，底层按钮无法被点击，即使使用 `force: true` 也可能失败（dialog 的 overlay 拦截了 pointer events）
3. **需要使用 Escape 键关闭弹窗**：但 Escape 关闭弹窗后操作底层元素前需要等待（`waitForTimeout`）
4. **el-select 下拉选项获取方法**：需要通过 `page.evaluate()` 查找 `.el-popper` 或 `.el-select-dropdown` 中的 `.el-select-dropdown__item`，而非直接在 select 元素上查找
5. **下拉选项可能依赖前置选择**：课程顾问、班主任等下拉框需要先选择校区后才有选项数据
6. **列表页面默认不加载数据**：线索列表需要先选择校区并点击搜索后才会发起 API 请求
7. **API 响应体需要足够大的截取长度**：字典数据响应体很大，30KB 截取会导致 JSON 解析失败，需要至少 100KB

### 数据模型注意事项
1. **线索与学生是 1:1 关系**：每创建一条线索自动创建一个 StudentInfo 记录
2. **同一手机号可对应多条线索**：一个家长(userId)可为多个孩子创建不同线索(不同 studentId)
3. **校区(dept)是核心数据隔离维度**：几乎所有查询都需要先选择校区
4. **渠道是两级结构**：主渠道(7类) → 细分渠道(80+项)
5. **细分渠道名称中嵌入了年份和活动名**：会持续膨胀，是技术债
6. **编辑表单有 Bug**："董事长优惠类别"字段出现了两次

## 数据模型相关教训
- 旧系统 API 路径规律：模块化路径如 `/marketing/leads/page`、`/system/dept/list-all-simple`
- 所有实体都有 `tenant_id` 字段用于多租户隔离
- 所有实体都有审计字段：`creator`、`create_time`、`updater`、`update_time`、`deleted`
- `creator`/`updater` 是字符串类型的用户 ID（不是 BIGINT）

### 订单与支付模型发现（任务 4.2）
1. **系统基于芋道商城(yudao-mall)二开**：保留了 SPU/SKU、物流、售后等商城概念，教育场景下重新赋义
2. **金额单位不一致**：trade_order/trade_order_item 用"分"(INT)存储价格，但 trade_order_discount_log 的 beforePrice/discountPrice 用"元"(INT)
3. **adjustPrice 符号不一致**：订单表中 adjustPrice 是负数表示减价，但订单项表中是正数表示优惠额度
4. **支付渠道核心是 supervise（第三方监管平台）**：教育行业资金监管需求，每个校区对应不同法人主体的支付应用
5. **合同数据存在单个 JSON 字段(formData)**：包含学生信息、家长信息、课程信息、价格明细、电子签名URL等全部数据
6. **优惠体系四层叠加**：组合优惠→优惠券→优惠码→调价申请(+钱包抵扣)，每层在 orderItem 中有独立字段
7. **菜单结构极其庞大**：系统侧边栏有 200+ 个菜单项（含AI模块、打卡练习、知识库等非核心功能）

### Playwright 探测经验补充
8. **弹窗遮挡是主要障碍**：Element Plus 的 dialog overlay 会拦截所有 pointer events，需要先关闭弹窗才能点击底层元素
9. **page.goto 比菜单导航更可靠**：直接通过 URL 访问页面成功率高于通过侧边栏菜单导航
10. **localStorage ACCESS_TOKEN 存储格式特殊**：token 被封装在 JSON 对象中（带 c/e 等元数据字段），不能直接作为 Bearer Token 使用
11. **网络拦截是最可靠的数据获取方式**：page.on('response') 拦截比 page.evaluate 内 fetch 更稳定，因为不需要手动处理 token

### 教务模块探测经验（任务 4.3）
12. **URL猜测不可靠**：教务模块的页面路由完全无法猜测（12/12全部404），必须通过权限API(`/system/auth/get-permission-info`)获取真实路由
13. **权限API是路由发现的金钥匙**：`get-permission-info` 返回完整的菜单树和路由定义，比猜测URL或点击菜单导航效率高100倍
14. **时间字段三种表示并存**：日期用 `[2026,2,10]` 数组，时间用 `[15,30]` 数组，时间戳用毫秒整数——旧系统Java后端的典型特征(LocalDate/LocalTime序列化)
15. **考勤快照字段是审计关键**：每条考勤记录保存扣费时刻的余额快照(snapPeriodRemains/snapTuitionRemains)，新系统应设计独立的课时变更日志表
16. **课时调整成对出现**：跨学期转课操作会同时生成转出(F5)和转入(F6)两条记录，checkTime相同，必须原子处理
17. **班级命名嵌入大量元信息**：全名包含8个维度(校区+学期+课程+教师+代号+级别+细分+教室-日期)，新系统应使用结构化字段替代

### 二次审查经验（任务 4.6）
18. **page.request.get 不共享页面认证**：直接用 `page.request.get` 发API调用会401，token 从 localStorage 提取的值格式不对（可能是数字而非字符串）。**必须使用页面导航+网络拦截方式**探测数据
19. **"报名办理"是操作页面不是列表页**：`/student/order/index` 加载的是课程列表和支付配置，用于创建新报名，不是查看报名记录
20. **student_class_hour 是"报读"的实际数据**：订单支付后生成课时记录，每个 orderItem 按 seasonTag 拆分为多条 class_hour
21. **学生信息分两张表**：`student_info`(基础) + `student_detail`(扩展)，通过 studentId 关联
22. **金额单位确认扩展**：student_class_hour 的 tuition/unitPrice 是**元(DECIMAL)**，pay_wallet 是**分(INT)**，promotion_code 的 fullAmount/deductAmount 是**元(INT)** —— 新系统必须统一
23. **到访记录含结构化问卷(questionnaire)**：JSON 字段包含 source/phonics/purpose/freeTime/experience 等字段
24. **优惠码是最活跃的优惠渠道**：10,825条 vs 优惠券104条 vs 组合优惠147条
25. **学生详情页加载 7 个关联 API**：info/get → leads/get/by/student → wallet/get/by/student → detail/get → classes/student → class-hour/list → referral/get/list

### Phase 2 实现经验
26. **User 模型字段注意**：Prisma 中 User 模型用 `nickname` 而非 `name`，引用 User 关联时 select 要用 `{ id: true, nickname: true }`，而 Student/Campus/Course 等实体用 `name`
27. **`@radix-ui/react-badge` 不存在**：npm 中没有这个包，Badge 组件是纯 HTML/CSS 实现无需 Radix 依赖
28. **zsh 路径中括号需引号**：创建 `(auth)` / `(dashboard)` 等 Next.js 路由组目录时，路径必须用单引号包裹避免 zsh glob 展开
29. **ESLint prefer-const**：Next.js build 时 `let` 声明后未重新赋值会报 error（不是 warning），必须用 `const`
30. **Prisma JSON 字段类型**：Zod `z.record(z.unknown())` 生成的类型与 Prisma 的 `InputJsonValue` 不兼容，需要 `as Prisma.InputJsonValue` 类型断言
31. **不是所有模型都有 deletedAt**：Attendance, Refund, Role 等模型没有 `deletedAt` 字段，查询时不能假设存在该字段。写 service 前先确认模型定义
32. **User 模型必填字段**：创建 User 时 `username` 和 `passwordHash` 是必填字段；`campusId` 是关联字段需用 `campus: { connect: { id } }` 方式
33. **use-fetch hooks 签名**：`usePaginatedFetch<T>()` 不接受 URL 参数，返回 `fetchData(url)` 函数；`useMutation()` 不接受参数，返回 `mutate(url, method, body?)` 函数
34. **scripts 目录排除**：迁移脚本等非应用代码需要在 tsconfig.json 的 exclude 中排除，否则 Next.js build 会检查并报错
35. **Playwright getByLabel 需要 htmlFor/id 关联**：原生 `<label>` 标签必须有 `htmlFor` 且对应 `<input>` 必须有 `id`，否则 `getByLabel()` 无法定位。shadcn/ui 的 `FormLabel`+`FormControl` 自动关联，但手写 `<label>` 需手动添加
36. **Playwright E2E 表单提交用 waitForResponse**：`useMutation` + `dynamic()` 组件可能导致对话框不自动关闭（`res.json()` 挂起），应使用 `page.waitForResponse()` 验证 API 响应 + 手动关闭对话框 + 刷新验证数据
37. **Playwright 筛选区域定位**：筛选栏通常用 `<div>` 而非 `<form>`，测试中不要用 `page.locator("form")` 定位筛选器，用 `getByText` 或 `getByPlaceholder` 定位具体元素

### React 18 / Next.js 开发模式经验
42. **React 18 Strict Mode 下 useRef 初始值被 cleanup 覆盖**：`useMutation` 中 `mountedRef` 初始值为 `true`，effect cleanup 设为 `false`。Strict Mode 模拟卸载时 cleanup 执行了 `mountedRef.current = false`，但 effect body 没有重置为 `true`。结果所有 mutation 请求在 `if (!mountedRef.current) return null` 处被拦截，返回 null。**修复：在 useEffect body 中显式设 `mountedRef.current = true`**
43. **用户停用需立即生效**：JWT 策略下 token 在过期前一直有效，停用用户不会被立即踢下线。解决方案：在 jwt callback 中每次请求从 DB 校验用户状态（轻量 select status + deletedAt），发现停用/删除则标记 `token.disabled = true`，session callback 检测后返回空 session 触发登出

### A/B 双轨对比测试经验
38. **旧系统 API token 注入无效**：通过 POST `/system/auth/login` 获取 token 后注入 localStorage 并刷新，页面仍停留在登录页。原因可能是芋道系统前端 Vuex/Pinia store 中缓存了认证状态，仅 localStorage 不够。**UI 登录是更可靠的方式**
39. **旧系统 hash 路由不可预测**：`/#/student/leads`、`/#/student/info` 等猜测路由全部失败（页面停留在首页）。必须通过**侧边栏菜单导航**或**权限 API 获取真实路由**（验证了 lessons.md #12）
40. **A/B 对比测试应用软断言**：旧系统作为对比基准，其路由/DOM 结构不完全可控。对旧系统的断言应用"软断言"（`console.warn` 而非 `expect`），避免旧系统问题阻断整个测试流程。硬断言仅用于新系统验证
41. **storageState 跨域限制**：Playwright `storageState` 保存的是特定域名的 cookies/localStorage，用于旧系统时需要在同一 `BrowserContext` 中创建，不能跨新旧系统共享
44. **凭证修改需 credentialVersion 机制**：JWT 策略下修改用户密码/登录名后，旧 token 仍有效直到过期。解决方案：User 模型增加 `credentialVersion` 字段，每次凭证变更自增，jwt callback 的 DB 校验中比对版本号不一致则强制登出。复用现有 60 秒 DB_CHECK_INTERVAL，无需额外的 token 黑名单
45. **自定义分页按钮必须双向 disabled**：使用简易 `上一页/下一页` 按钮时，`上一页` 有 `disabled={page <= 1}` 但很容易遗漏 `下一页` 的 `disabled={page >= Math.ceil(total / pageSize)}`。**通用分页组件 `DataTablePagination` 已正确处理**，但手写分页按钮的页面（settings/promotions/finance）全部遗漏。教训：优先使用通用组件，避免重复手写分页逻辑

### 环境配置与部署经验
46. **环境变量文件命名严格遵守 Next.js 规范**：开发环境用 `.env.development`(模板) + `.env.development.local`(真实密钥)。绝不创建 `.env.local`（这个文件会覆盖所有环境的变量，破坏环境隔离）。已在 INSTRUCTIONS.md 6.3 和 8.2 节有明确规定
47. **开发模式架构：所有服务均以容器运行**：docker-compose.dev.yml 包含 app-claude(Next.js) + postgres-claude + meilisearch-claude + tunnel-claude。Tunnel 通过容器名 `http://app-claude:3000` 代理，符合内部通信闭环原则。端口映射 20300:3000
48. **`.env.development` 模板文件中严禁真实密钥**：AUTH_SECRET 和 CF_TUNNEL_TOKEN 等敏感数据只能出现在 `.env.development.local` 中。模板文件用 `<GENERATE: ...>` 或 `<DEV_CLOUDFLARE_TUNNEL_TOKEN>` 占位符。已在 INSTRUCTIONS.md 6.4 节有明确规定

### 测试数据管理经验
49. **现有测试数据和密码逻辑不可擅自修改**：已通过测试迭代的数据（用户名、密码、mustChangePassword 等）绝不删除或改动。只可新增数据。如因数据库结构变化需重新注入，必须基于原有数据生成
50. **RBAC 测试需专用用户**：`mustChangePassword: true` 的用户（sales_1、teacher_1_1 等）在 E2E 测试中改密后密码变化，导致测试不可重复运行。解决方案：新增专用测试用户（test_sales、test_teacher、test_sales_5），设置 `mustChangePassword: false`，密码固定 `abc123`，与原用户拥有相同角色和校区
51. **任何功能/代码修改必须先沟通获得用户同意**：不得擅自修改已通过测试的逻辑。遇到问题先提出方案，经用户确认后再执行
52. **开发环境不使用 `npm run dev`**：所有服务（包括 Next.js）均以 Docker 容器运行（`app-claude`）。绝不在主机上运行 `npm run dev`。容器通过 `./deploy.sh dev up` 一键启动
53. **每次修改必须通过 Tunnel 验证**：代码修改、功能测试通过后，必须用 Playwright 登录 Cloudflare Tunnel 域名（`https://ems-dev-claude.ben-le.net`）验证有效性。不能只在 localhost 测试就认为完成

### API 权限与前端交互经验
54. **表单下拉数据源的权限问题（举一反三）**：当前端表单需要从 API 获取下拉选项（如课程顾问列表、校区列表）时，必须确保该 API 对当前用户角色可访问。例如 `/api/users` 需要 `settings:read` 权限，但 sales 角色在线索表单中需要选择课程顾问。解决方案：API 增加 `simple=true` 模式，仅返回 `id` + `nickname`，权限降级为"仅登录"，完整模式仍需原有权限。**规则：每次遇到权限问题，必须全局搜索所有调用相同 API 的前端组件，检查是否存在同类问题，一并修复**
55. **举一反三原则（铁律）**：修复任何 bug 或问题后，必须全局搜索同类型/相关的问题，检查是否存在类似情况并一并解决。不能只修一个点就结束，要系统性地排查：(1) 搜索相同 API 的所有调用方 (2) 搜索相同模式的所有页面 (3) 检查不同角色下的功能可用性
56. **每次代码修改后必须重启容器**：容器模式下热更新不可靠，修改代码后必须执行 `docker restart app-claude` 并等待 `Ready` 输出，然后再用 Playwright 验证。标准流程：修改代码 → `docker restart app-claude` → 等待就绪 → Playwright 测试验证

### 业务规则经验
58. **数据行级过滤设计模式**：通过 `getDataScope(ctx)` 在 API Route 层判定数据范围（all/campus/sales/teacher），然后注入到 Schema 查询参数中，由 Service 层统一处理 WHERE 条件。这种模式避免了在 Service 层引入认证上下文的耦合，保持了 Schema → Service → API 的清晰分层。过滤参数由 API 层强制注入、前端无法绕过
59. **receptionist 权限扩展原则**：receptionist（前台）定位为"校区管理员助理"，权限等同 campus_admin 除了 settings:read/write。数据范围为校区级（campusId 过滤），不做行级过滤。修改 permissions.ts 时需逐项确认，避免遗漏
60. **行级过滤的边界判断**：不是所有模块都需要行级过滤。courses/categories/skus（课程目录）、class-hours（课时记录关联太深）、promotions（优惠活动）保持校区级可读即可。过度过滤会导致业务流转断裂（如 sales 看不到课程无法下单）

57. **角色分层互斥 + 单校区限制**：角色分两层，不可混选：
    - **管理层**（可多校区）：super_admin、campus_admin、finance
    - **执行层**（单校区）：sales、teacher、receptionist
    - 选了管理层角色后执行层被禁用（灰色不可点），反之亦然
    - 取消所有角色后互斥解除
    - 如需一人兼任两层角色，创建多个账号解决
    - 实现文件：`settings/page.tsx` 中 `isRoleDisabled()` + `isSingleCampus` + `toggleRole()` 联动
