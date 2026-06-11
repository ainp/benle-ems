# 方案：支付多商户化 + 收入轮换（P1 地基 / P2 轮换）

> 状态：规划中（已与用户对齐核心语义，待 P1 细节拍板后开工）
> 关联：lessons #141（半成品接通）、plan_m26_rls（RLS 多租户边界）、plan_franchise（加盟商 Org 模型）

## 0. 需求定调（已与用户确认）

- **收款账户 与 记账归属 解耦**，两条独立的轴：
  - **记账归属**（营收算谁的、业绩、报表、加盟分润）= 永远跟随报名校区 `order.campusId`，**不变**。
  - **收款账户**（钱实际进哪个微信/支付宝/POS/监管账户）= 按规则选择，可与报名校区不同，**自动轮换 + 支持人工指定**。
- **目标**：让各**公司实体账户实际到账的现金流量趋于均衡**，账面记账口径纹丝不动。
- **法人粒度**：**法人 = Campus**（每校区一个独立法人公司，Campus 已有 `contractCompanyName`/`contractLegalRep`/`contractSealUrl` 承载法人信息）。
- **集团 / 轮换边界 = Organization**：
  - HQ org 内多个直营法人（珠海/中山南朗/东莞主校…）彼此独立法人，但同属本乐直营、可互相代收均衡。
  - **每个加盟商 org 内部若有多法人，同理可内部轮换**。
  - **Org 之间永不跨**：加盟商互不隶属，资金与收入绝对隔离（与 M2.6 RLS 边界天然吻合）。
- **连带财务后果（已知会用户）**：收款账户跨法人 → 产生跨实体往来款（B 代 A 收、B 欠 A）。仅允许在同一 Organization 内发生；需要清分台账（P2）。

## 1. 现状盘点（代码事实）

| 方式 | 子渠道 | 现状 |
|---|---|---|
| `offline` | `emergency_qr` 应急码 | ✅ 已 per-campus（`CampusQrCode` 表 + 校区维度展示） |
| `offline` | `pos` / `yue_prepay` / `national_supervise` | ⚠️ 仅凭证上传 + 财务审核，无"账户/商户"概念 |
| `wechat` | Native 扫码 | ❌ 全局单商户：`lib/wechat-pay.ts` 模块级单例 `_config` 读唯一一套 `process.env.WECHAT_PAY_*` |
| `alipay` | 当面付 | ❌ 全局单商户：`lib/alipay.ts` 同样读唯一一套 `process.env.ALIPAY_*` |

**半成品（lessons #141 模式）**：`CampusPaymentApp.config Json?` 注释写「微信/支付宝的 appId, mchId 等」「各校区独立的支付配置（对应不同法人主体）」，但 `wechat-pay.ts`/`alipay.ts` 从未读过它，在线支付创建（`createWechatPayment`/`createAlipayPayment`）也没有 campus 维度。

**已具备的边界设施**：`Organization`(direct/franchisee，含 `legalEntityName`/`taxId`) → `Campus.organizationId` → `Order.campusId` → `Payment.organizationId`（冗余）+ M2.6 RLS 多租户隔离。

## 2. ⚠️ P1 最大技术难点：多商户回调的"密钥定位鸡生蛋"

多商户后，一笔回调进来必须先知道"用哪个商户的密钥验签/解密"。

- **微信回调**：body 的 `resource` 是 AES-256-GCM **密文**，解密需要**该商户的 `apiKeyV3`**；而 body 明文部分**没有商户号**（`out_trade_no` 在密文里）→ **无法用统一回调地址反查密钥**。
- **正确解法（行业标准）**：**下单时给每个商户下发专属 `notify_url`，URL 路径携带 accountId** → 回调路由 `/api/payments/wechat/notify/[accountId]` 按路径直接定位该账户密钥 → 再验签解密。
- **支付宝回调**：表单明文含 `app_id`，理论上可反查；但为两端统一，**同样走带 accountId 的 notify_url**。
- 现有 `notify_url` 来自全局 env（`WECHAT_PAY_NOTIFY_URL` / `ALIPAY_NOTIFY_URL`），P1 必须改为"按选中的收款账户动态生成"。

> 纠正：早期口头方案曾说"统一地址 + out_trade_no 反查"，对微信不成立（密文反查不了），最终以带 accountId 的 notify_url 为准。

## 3. P1 数据模型设计（DBA 视角）

### 3.1 新增 `MerchantAccount`（收款账户，一等公民）

不复用 `CampusPaymentApp.config`（god-json 无法做选择器/限额/统计/唯一约束）。

```
model MerchantAccount {
  id             String  @id @default(cuid())
  // 归属法人 = 校区；冗余 organizationId 作轮换边界（= campus.organizationId）
  campusId       String
  organizationId String
  channel        String  // "wechat" | "alipay" | "pos" | "yue_prepay" | "national_supervise"
  name           String  // "本乐珠海-微信商户"
  status         Int     @default(1) // 1=启用 0=停用

  // 凭证引用（私钥/apiKeyV3 绝不明文进库，见 §3.3）
  credentialRef  String? // sops key 名 或 加密 blob 引用

  // 轮换/限额（P2 用，P1 先建好字段）
  weight          Int?   // 人工权重
  dailyLimitCents  Int?
  monthlyLimitCents Int?

  // 线下渠道用（pos/yue_prepay/national_supervise/应急码图）
  qrImageUrl     String? // 静态码图（可迁移 CampusQrCode 或并存）

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@index([organizationId, channel, status]) // 轮换池查询主索引
  @@index([campusId])
  @@map("merchant_accounts")
}
```

### 3.2 `Payment` 增收款主体字段（与记账归属分离）

```
payeeAccountId String?  // 实际收款账户
payeeCampusId  String?  // 实际收款法人（= account.campusId，冗余便于报表）
payeeOrgId     String?  // 实际收款集团（= account.organizationId）
// 已有 organizationId 含义不变 = 记账归属（order.campus.organizationId）
```
- `payeeCampusId == order.campusId` → 本校自收（无往来款）。
- `payeeCampusId != order.campusId`（必在同 org 内）→ 跨法人代收，P2 进清分台账。

### 3.3 凭证安全存储 —— ✅ 采用路线 A（sops 引用，不进库；见 §7）

微信需 `mchId/apiKeyV3/serialNo/私钥PEM/appId`；支付宝需 `appId/应用私钥/支付宝公钥`。两条路线：

- **路线 A：sops 引用（不进库）**——`MerchantAccount.credentialRef` 存 key 名（如 `WECHAT_MERCHANT_ZHUHAI`），真凭证在 sops 加密的 env/文件，运行时按 key 取。延续 M2.6 `ems_app` 密码同机制，私钥永不进 DB，最安全；缺点：加账户要改 env + 部署，**加盟商无法后台自助配**。
- **路线 B：字段级加密入库**——主密钥（env）加密后存 DB blob，财务/加盟商可在后台自助加商户；缺点：需实现字段级加解密 + 主密钥轮换，私钥（密文）进 DB。

### 3.4 迁移与回滚

- migration 仅 `CREATE TABLE merchant_accounts` + `ALTER payments ADD COLUMN`（全 nullable，零回填风险）。
- 兼容期：`payeeAccountId == null` 的支付走旧全局 env 单商户路径（灰度），逐校区配齐后切换。
- 回滚：新列 nullable + 旧路径保留 → 直接停用选择器即可回退。
- 遵守铁律 19/20：走 migration，不 db push；`db:check-drift` 必须绿。

## 4. P1 收款账户选择器（先支持"本校自有账户"，轮换留接口）

`resolvePayeeAccount({ campusId, channel, orgScope }): MerchantAccount`
1. 记账校区 = `order.campusId`（不动）。
2. 候选池 = `MerchantAccount` where `organizationId = campus.organizationId AND channel = ? AND status = 1`。
3. **P1 策略**：优先选 `campusId == order.campusId` 的本校账户；缺失则报"该校区未配置 X 渠道收款账户"（不静默跨收）。
4. 选中后：`createNativeOrder`/`createPrecreateOrder` 用该账户凭证 + 专属 notify_url 下单；`Payment` 落 `payeeAccountId/payeeCampusId/payeeOrgId`。
5. **P2 策略**：池内按"实收最低优先 / 加权配额 / 轮询"自动选 + 人工覆盖（接口已在此预留）。

## 5. P1 客户端改造（lib 工厂化）

- `lib/wechat-pay.ts` / `lib/alipay.ts`：把模块级单例 `getConfig()` 改为 `getConfig(account)` 工厂（按账户凭证构造），dev mock 短路保留。
- 下单接口签名加 `notifyUrl`（按账户动态生成，不再读全局 env）。
- 回调路由新增 `[accountId]` 段：`/api/payments/wechat/notify/[accountId]` + `/api/payments/alipay/notify/[accountId]`；旧无参路由保留作灰度兜底（读全局 env）。
- `handleWechatNotify`/`handleAlipayNotify`：金额校验（P3-1）、乐观锁（P3-2）逻辑不动，仅入口多一层"按 accountId 取密钥验签"。

## 6. P1 后台 UI（系统设置 → 收款账户）

- 校区维度 CRUD：每校区可配 wechat/alipay/pos/yue_prepay/national_supervise 各账户；凭证录入按 §7 选路线呈现。
- 权限：`settings:write`；加盟商仅见本 org（复用 `resolveCampusFilter` + RLS）。
- 应急码 `CampusQrCode` 关系：P1 并存（线下码继续走旧表），P2 评估是否并入 `MerchantAccount`。

## 7. 决策记录（已拍板）

1. ✅ **凭证存储 = 路线 A（sops 引用，不进库）** —— 加盟商商户号由**总部代为录入配置**（用户 2026-06-11 定）。
   - `MerchantAccount.credentialRef` 存 sops key 名（如 `WECHAT_MERCHANT_ZHUHAI`），真凭证在 sops 加密 env，运行时按 key 取；私钥永不进 DB。
   - 加 / 改商户 = 总部更新 sops env + 部署。后台 UI 只录非敏感元数据（名称 / channel / 限额 / credentialRef 指向哪个 key），不录私钥明文。

## 8. P2 预留（本期不实现，仅留接口/字段）

- 自动轮换算法：实收最低优先 + 限额削峰 + 人工权重覆盖。
- 跨实体往来款清分台账 `InterEntitySettlement`（B 代 A 收 X，月结）。
- 双口径报表：记账营收（按报名校区）vs 实收现金（按收款法人）。

## 9. P1 验证清单（开工后逐条勾）

- [ ] migration 落库 + `db:check-drift` 绿（dev/prod 三方一致）
- [ ] 同 org 两校区各配微信商户，下单分别走各自商户号（mock 断言 notify_url 带正确 accountId）
- [ ] 微信/支付宝回调按 `[accountId]` 用对应密钥验签解密成功；错误 accountId 拒绝
- [ ] 未配账户校区下单 → 明确报错，不静默跨收
- [ ] `Payment.payeeAccountId/payeeCampusId/payeeOrgId` 正确落库
- [ ] 加盟商后台只见本 org 账户（RLS + 行级过滤）
- [ ] 凭证不以明文出现在 DB / 日志 / 接口响应
- [ ] P3-1 金额校验 + P3-2 乐观锁回归不破（沿用 verify-callback-money.mts）
- [ ] tsc 0 错 + dev 端到端 verify 脚本全绿 + prod 制品同一性确认

## 10. P1 实施步骤（开工跟踪）

1. [x] **数据模型** —— `MerchantAccount` + `Payment` payee 字段；migration `20260611051810_add_merchant_accounts_and_payment_payee`（dev 已应用，client 已生成，`db:check-drift` 归零）
2. [x] **RLS 隔离** —— `merchant_accounts` 纳入 M2.6 deny-by-default RLS（migration `20260611052000_rls_merchant_accounts`）。
   ⚠️ M2.6 RLS 表清单**散落三处，必须同步**（Codex 复审教训）：① cron `rls-shadow-audit.RLS_TABLES`（表名）② cron `monitor-organization-null.MONITORED_TABLES`（表名）③ 运行时 `prisma-rls-context.RLS_TABLE_MODELS`（Prisma model 名，漏了它则无上下文裸访问不告警）。
   `verify-merchant-rls-dev.mts` 7/7 全绿：org A/B 互不可见 + 无上下文 deny 0 + bypass 全见 + no-context 告警含 MerchantAccount。
3. [x] **凭证读取层（路线 A）** —— `getConfig(credentialRef)` 按 `MERCHANT_{校区拼音}_{WECHAT|ALIPAY}_{FIELD}` 读 sops env，per-ref 缓存；无 ref fallback 全局（灰度）；私钥不进库。
4. [x] **lib 工厂化** —— `wechat-pay.ts`/`alipay.ts` 全函数透传 `credentialRef`（下单/查单/退款/关单/验签/解密）+ 下单 `notifyUrl` override（给步骤5 [accountId] 回调）；dev mock 保留；**新参全可选 → 现有调用点零改动走全局**。`verify-merchant-config-dev.mts` 5/5：微信/支付宝 ref 隔离（错 ref 解不开/验不过）+ 缺失报错指向具体商户。tsc 0 错。
5. [x] **回调路由 [accountId]** —— 新建 `/api/payments/{wechat,alipay}/notify/[accountId]`：按 accountId 查 `credentialRef` → 用该商户密钥验签解密 → handler 加 `expectedAccountId` 参数校验 `=== payment.payeeAccountId`（防 A 回调地址推进 B 的支付）；旧无参路由保留灰度兜底；P3-1/P3-2 逻辑一行未动。
6. [x] **收款账户选择器** —— `resolvePayeeAccount(tx, campusId, channel)`（本校启用账户，缺失即抛错，轮换留 P2）接入 4 个下单入口（订单/定金 × 微信/支付宝）+ 下单传 `credentialRef`+带 accountId 的 `notifyUrl` + `Payment` 落 `payeeAccountId/payeeCampusId/payeeOrgId` + 关旧单用原商户凭证。
   验证：`verify-merchant-payment-dev.mts` 7/7（下单落 payee + 缺账户报错 + 回调 accountId 双向校验 + 被拒不误推进）+ `verify-callback-money.mts` 回归 12/12（P3 防御 + 无参灰度兼容完好）+ tsc 0 错。
7. [x] **后台 UI** —— 系统设置 →「收款账户」tab（isAdmin 可见）：按校区分组列表 + 新增/编辑/启停/删除 dialog；仅录非敏感元数据（校区/渠道/名称/credentialRef/限额/状态），私钥走 sops。
   后端 `merchant-account.service` + `/api/merchant-accounts`（GET settings:read / POST·PATCH·DELETE settings:write）；create 派生 organizationId + orgScope 越权校验，delete 有支付记录禁删（引导停用）。
   验证：`verify-merchant-account-crud-dev.mts` 8/8（派生 org + 越权拒绝 + 禁删守卫 + 正常删）+ tsc 0 错。⚠️ UI 可视渲染待 dev 容器重启后人工/Playwright 验收。
8. [x] **prod 部署 + 验证** —— ✅ 2026-06-11 上线。**零窗口部署手法**（避开 ssh-deploy 的 up-then-migrate 窗口，见 lessons #272）：superuser psql 先手动跑 2 个 migration SQL（建表+RLS）→ 算 sha256 checksum 手动登记 `_prisma_migrations`（后续 `migrate deploy` 见「No pending」跳过）→ SQL 批量建 30 账户（15 校区×微信/支付宝，全 `credentialRef=NULL` 走全局灰度）→ 再 ssh-deploy（up 时表+账户已就绪、无缝）。制品同一性 BUILD_ID `LXsneVSwyR49G6arKhd5j` 一致 + 新旧回调路由并存。smoke 级别1：印象城/东莞星河城各下单出微信 code_url，**payee 解耦坐实**（加盟商订单 payeeOrg=加盟商 org、凭证走全局印象城；payeeAccountId 精确落各校区不串）。**Codex stop-review 修复**：app-claude 加 `env_file` 注入动态 `MERCHANT_*`（lessons #271）。**凭证终态**：HQ 9 校区（含体育中心试运营、印象城）NULL 走全局印象城真凭证（同 org 代收合法）；加盟商 6 校区切各自拼音挡下等真凭证（防跨 org 误收）。文档 `docs/payment-merchant-credentials-guide.md`。commit 0081cda+958b7a5。
