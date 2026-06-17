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

## P1 下单生成课时(class-hour-generator)
- [ ] 现行体系:按期 season 分组 → per-(item×accountType) 建 ClassHour;回填 rootCategoryId/accountType
- [ ] 命中现行品类但写不出 accountType → 抛错(fail-closed),不回退老逻辑
- [ ] 历史课程路径:一行不改

## P2 扣课时(balance.service + attendance)
- [ ] `deduct/credit/calculateRefund/executeRefund`:账户键按 ClassHour.accountType 分流(现行 (rootCat,accountType) / 历史 courseId)
- [ ] `batchAttendance/modifyAttendance`:按班级 accountType 决定账户键
- [ ] `checkAndDetachIfPeriodLow`:按账户余额判定自动退班

## P3 选班/建班(class.service + schemas + UI)
- [ ] `enrollStudents`:现行按 (rootCat,accountType) 匹配账户余额 ≥ deduct;历史不变
- [ ] `createClass/updateClass` + `schemas/class.ts`:加 accountType;命中现行品类必须写
- [ ] 班级表单 UI:现行课程季节下拉 → 正规/假期二选一

## P4 退费(finance-refund)
- [ ] 按期退(refundType=2)/整单退(3):扣减对应账户 ClassHour;理论值算法不变

## P5 转期禁用(period-transfer)
- [ ] 现行体系禁用转期入口(同账户换班替代);历史保留

## P6 余额展示 + UI
- [ ] `getBalanceByDeliveryMode` → 按 accountType 分桶 + `wechat-notification`
- [ ] 订单详情 `order-items-card` / 选班 `period-class-picker-dialog`:现行按账户展示

## P7 测试
- [ ] Vitest:纯函数 / 下单拆账户 / 扣课时隔离 / 退费 / fail-closed
- [ ] Playwright dev:现行体系下单→选班→点名→退费 全链
- [ ] 隔离回归(最高优):历史课程 8722+ 活跃课时行为 1:1 不变
- [ ] 上线前置闸门:审计 SQL 命中现行品类 = 0

## P8 prod(待用户确认)
- [ ] 前置闸门审计 → migrate deploy → seed 白名单 → prod smoke
