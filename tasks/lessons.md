# 经验与教训沉淀

> 此文件记录在逆向工程和重构过程中踩过的坑和学到的经验教训。
> 每次开启新会话或进入新任务前，必须首先阅读此文件。

## 通用规则
- 在摸清数据模型和逻辑前，绝对禁止编写任何新系统的重构代码
- 所有发现必须写入本地 Markdown 文件，严禁仅在聊天框口头总结
- 每完成一个子模块必须暂停并等待用户审批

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
