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
