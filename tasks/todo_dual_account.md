# TODO:课时账户重构 —— 双账户(正规课/假期课)

> 分支 `refactor/dual-account`(主目录,非 worktree)· 方案见 `plan_dual_account.md`
> 铁律:每阶段 dev 验证 → 阶段性 commit;全程 dev 全绿 + 用户确认后才 prod。

## P0 地基(schema + 配置 + 纯函数)✅ 完成
- [x] schema 加 `ClassHour.accountType` + 复合索引 `(studentId, rootCategoryId, accountType)`
- [x] schema 加 `Class.accountType` + 索引 `(categoryId, accountType)`
- [x] migration `20260617022349_add_dual_account_type`(create-only review → deploy → db:check-drift 无漂移)
- [x] `lib/account-type.ts`:`seasonToAccountType()` + `isDualAccountRootCategory()` + `resolveRootCategoryId()` + 白名单读取(解析失败 fail-closed)
- [x] `SystemConfig` seed 白名单 `dual_account_root_category_ids` + instrumentation 启动期校验
- [x] 单测 `tests/unit/account-type.test.ts` 10/10 + tsc 0 错

## P1 下单生成课时(class-hour-generator)✅ 完成
- [x] 现行体系:按期 season 分组 → per-(item×accountType) 建 ClassHour;回填 rootCategoryId/accountType
- [x] 命中现行品类但写不出 accountType → 抛错(fail-closed),不回退老逻辑
- [x] 历史课程路径:一行不改

## P2 扣课时(balance.service + attendance)✅ 核心完成
- [x] `deduct`:加 rootCategoryId/accountType 账户键 + buildAccountWhere 分流(现行 (rootCat,accountType) / 历史 courseId)
- [x] `batchAttendance/modifyAttendance`:按班级 accountType 决定账户键
- [x] `checkAndDetachIfPeriodLow`:现行按账户余额、历史按 OrderItemPeriod
- [ ] `calculateRefund/executeRefund`:账户键(退费用)→ 并入 P4

## P3 选班/建班(class.service + schemas)✅ 后端完成
- [x] `enrollStudents`:现行按 (rootCat,accountType) 账户余额 ≥ deduct;历史 OrderItemPeriod(不变)
- [x] `createClass/updateClass` + `schemas/class.ts`:加 accountType;命中现行品类必填、historical 跳过
- [ ] 班级表单 UI:现行课程季节下拉 → 正规/假期二选一(前端,待 P6 一并)

## P4 退费(finance-refund)✅ 完成
- [x] 按期退 approvePeriodRefund:归集 (orderItemId,accountType) + 扣对应账户;整单退 findMany 清所有账户
- [x] 端到端 P4 case:退暑期→假期清零/正规不动(不扣错账户)
- 注:refundType=1 按课时 FIFO 现行体系不走,保留历史口径

## P5 转期禁用(period-transfer)✅ 完成
- [x] previewTransfer 加 isDualAccountByCourseId 守卫(现行 rolling+seasonal 都拒);历史不变
- [x] 端到端 P5 case:现行体系期 previewTransfer 被拒

## 端到端 integration ✅ 9/9(P1 拆账户 / P3 建班+选班 / P2 点名隔离 / P4 退费 / P5 转期拒 / P6 接入)

## P7 班级绑品类返工(用户纠正:现行班级=品类+账户,不绑子课程;courseId 留空)
- [x] P7.1 CourseOption 加 categoryId/category;班级表单课程下拉现行折叠为「品类」项,选品类→categoryId
- [x] P7.2 use-class-crud:classCategoryId state + open/save;现行按 categoryId 判定、courseId 留空
- [x] P7.3 createClass:isDualAccountByCategoryId 判定;categoryId+accountType,courseId=null,season=null
- [x] P7.4 班级列表课程列:现行显示 cls.category 品类名+账户徽标
- [x] P7.6 补课适配:batchCreateRemedial 现行班级不抛错 + getBalance(accountKey) 校验余额;getBalance/check 加 accountKey
- [x] P7.7 端到端 9/9(现行建班只传 categoryId、courseId=null 验证)
- [x] P7.5 通知适配:getBalanceBuckets 统一分桶(现行 regular/holiday 账户池 / 历史 rolling/seasonal);
       修真 bug(batchAttendance 通知 courseId=null 匹配历史孤儿)+ 口径(check 函数账户池跨子课程);
       send 函数 deliveryMode→bucketKey/bucketLabel;端到端 12/12

## P6 余额展示 + UI ✅ 完成
- [x] P6(1) 订单详情课时账户按「正规课/假期课」分组(page.tsx 接入 ClassHourAccountGroups + getOrderById/order-detail-types 加 accountType);端到端 8/8(Codex stop-review:已确认真接入,非死代码)
- [x] P6(2) 班级表单:现行体系课程 → 课程下拉 1 项 + 「正规课/假期课」账户选择器(getAllCoursesSimple 加 isDualAccount;编辑态 disabled);端到端 9/9
- [x] P6(3) 学生课时页(students/[id] tab-class-hours):现行体系按「品类×账户」聚合(正规课/假期课);现行账户隐藏 FIFO 退课(引导走订单按期退);历史按 course 不变
- [x] (可选) getBalanceByDeliveryMode → accountType 分桶 + wechat-notification 余额通知 —— **P7.5 已覆盖**:getBalanceBuckets(class-hour-balance.service.ts:136)现行走 (rootCategoryId,accountType) 账户池单桶 / 历史走 rolling+seasonal 双桶;wechat-notification.service.ts 三处调用(274/636/678)已全切换
- [x] 选班弹窗 period-class-picker-dialog —— **按设计不需账户改造**:它依赖 courseId、按 course+season 匹配 = 历史订单期路径;现行体系班级 courseId=null 不走它,走 P7.7「入班 dialog 按品类+账户聚合」(48698c4);符合 plan §3 抉择 E(现行入班真相源回归 ClassStudent、期 classId 弱化)

## P7 测试 ✅ 完成（dev 全绿）
- [x] Vitest 纯函数:account-type.test.ts（seasonToAccountType 全季节 + toAccountType + parseDualAccountWhitelist fail-closed 6 case）+ season.test.ts → 30/30
- [x] Vitest 下单拆账户 / 扣课时隔离 / 退费:dual-account.test.ts P1/P2/P4 → 绿
- [x] Vitest fail-closed:① 纯函数解析层 6 case ② 建班缺 accountType 抛错 ③ **新增集成层**——vi.spyOn 注入 isDualAccountRootCategory 抛错（模拟白名单损坏）→ generateClassHoursForOrder 整事务回滚、零脏数据。**用 spy 而非改全局 DB 白名单**：后者在 vitest 文件并行下会让其他读白名单的 integration 测试在损坏窗口期误失败（零副作用铁律，见 lessons）
- [x] **隔离回归(最高优)**:**新增** 3 case——非白名单品类下单→单条 accountType=NULL（不拆账户、走老 courseId FIFO）+ deduct courseId 分支只扣历史不碰现行账户 + 反向 deduct 现行账户键只扣现行不碰历史。证明双账户改造对历史课程零侵入
- [x] **上线前置闸门**:**新增** `scripts/verify-dual-account-gate.ts`（dev/prod 通用，部署前必跑）——活跃历史 ClassHour 命中现行品类=0。dev 通过 + **反盲点自证**：命中白名单总数 472（已归账 472 / 未归账 0），证明 JOIN 命中逻辑有效非「SQL 恒 0 假绿」
- 验证总账:纯函数 30/30 + dual-account.test.ts 16/16（原 12 + 隔离回归 3 + fail-closed 1）+ 闸门 dev 通过；全量回归对比证明零新增失败（10 个 pre-existing RLS 并行失败与本次无关）
- 注:Playwright 纯浏览器全链未单独建 spec —— 「下单→选班→点名→退费」逻辑层已被 dual-account.test.ts 端到端覆盖、入班 UI 由 verify-dual-account-enroll-dev.mjs 覆盖,边际价值低

## P8 prod(待用户确认)
- [ ] 前置闸门审计 → migrate deploy → seed 白名单 → prod smoke
