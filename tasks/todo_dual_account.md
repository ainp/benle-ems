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

## P6 余额展示 + UI(进行中)
- [x] P6(1) 订单详情课时账户按「正规课/假期课」分组(page.tsx 接入 ClassHourAccountGroups + getOrderById/order-detail-types 加 accountType);端到端 8/8(Codex stop-review:已确认真接入,非死代码)
- [x] P6(2) 班级表单:现行体系课程 → 课程下拉 1 项 + 「正规课/假期课」账户选择器(getAllCoursesSimple 加 isDualAccount;编辑态 disabled);端到端 9/9
- [x] P6(3) 学生课时页(students/[id] tab-class-hours):现行体系按「品类×账户」聚合(正规课/假期课);现行账户隐藏 FIFO 退课(引导走订单按期退);历史按 course 不变
- [ ] (可选) getBalanceByDeliveryMode → accountType 分桶 + wechat-notification 余额通知

## P7 测试
- [ ] Vitest:纯函数 / 下单拆账户 / 扣课时隔离 / 退费 / fail-closed
- [ ] Playwright dev:现行体系下单→选班→点名→退费 全链
- [ ] 隔离回归(最高优):历史课程 8722+ 活跃课时行为 1:1 不变
- [ ] 上线前置闸门:审计 SQL 命中现行品类 = 0

## P8 prod(待用户确认)
- [ ] 前置闸门审计 → migrate deploy → seed 白名单 → prod smoke
