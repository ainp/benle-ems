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

---

# P2：自动轮换 + 跨实体清分 + 双口径报表（2026-06-11 开工，用户定「C+A+B 全做，prod 直接启用」）

## 11. P2 总览 + ⚠️ 账实一致核心约束（最高优先级）

P2 = §8 三件事：**A 自动轮换** + **B 跨实体清分台账** + **C 双口径报表**。

### 11.1 现实前提（决定 P2 行为，必须铭记）

prod 当前 15 校区收款账户里：HQ 9 校区 `credentialRef=NULL`（**共享同一套真实凭证=印象城**）、加盟 6 校区拼音占位（sops 未配 → 下单 throw 屏蔽）。即**当前没有 ≥2 套真实独立到账商户**——轮换在「钱进哪个微信号」层面是空转的。

P1 遗留结构债：**「全局凭证」(印象城真凭证) 没有对应的 `MerchantAccount` 记录**（印象城旗舰当前 `credentialRef=NULL` 仍吃全局），故它无法作为轮换池成员、也无法被清分识别为「实际到账法人」。**清分账实一致的前置 = 把印象城旗舰正式化**（`credentialRef=YINXIANGCHENG` + 用户在 sops 配 `MERCHANT_YINXIANGCHENG_*`）。此步需用户在 sops 操作，代码不阻塞。

### 11.2 「prod 直接启用」的账实一致实现 = 数据驱动退化（不靠人工 flag）

| 概念 | 定义 | 规则 |
|---|---|---|
| **真实独立账户** | `status=1 且 credentialRef 非空` 的 `MerchantAccount` | 轮换池**只**纳入它们；`credentialRef=NULL`（共享全局）的账户视为「同一真实钱包」，**不入池、不参与跨法人分流** |
| **轮换退化** | 同 org 真实独立账户 `< 2` | `resolvePayeeAccount` 回到 P1 行为（本校账户/缺失抛错），payee=order.campusId，**绝不记清分** |
| **清分触发** | payee 与记账归属为**两个真实独立法人** | 仅 `payeeCampusId != order.campusId` **且二者均有真实独立账户、且 payeeOrgId==order.org`（同 org）** 才记一笔往来款；NULL 灰度态一律不记 |

⟹ 代码 prod 上线即生效；当前无 ≥2 真实账户 → 自然退化为 P1 本校自收、**零假账**；印象城正式化+体育中心接入后，轮换/清分对真实账户自动开始生效。**红线不变：跨 org 永不轮换、永不清分**（加盟商资金绝对隔离）。

## 12. P2-C 双口径报表（先做，零 migration、最低风险）

- **记账营收口径**（不动）：现有全部报表按 `order.campusId` / `order.organizationId`，营收/业绩/分润一字不改。
- **实收现金口径**（新增）：按 `Payment.payeeCampusId` / `payeeOrgId` 聚合 `Payment.price WHERE status=10`（已对账实收）。
- 落地点 `report-finance-revenue.service.ts`：新增 `getCashReceiptByPayee(filters)` —— 与现有 `getRevenueByCampus` 同结构但聚合维度换 `payeeCampusId`，并标注「本校自收 / 代 X 校区收 / 被 X 校区代收」三态（对比 order.campusId）。
- UI 财务报表加「实收现金流」视角卡：记账营收 vs 实收现金两列并排 + 差额（=净代收额）。当前 prod 两口径相等（payee 全=order.campusId），体育中心接入后才分叉——正好给试运营对账用。
- 验证：dev 造一笔「payeeCampusId != order.campusId」的已支付 Payment，断言记账口径仍归 A、实收口径归 B、差额吻合。

## 13. P2-A 自动轮换算法（改 `resolvePayeeAccount`，无 migration，字段 P1 已建）

`resolvePayeeAccount(tx, campusId, channel, opts?)`：
1. 候选池 = `MerchantAccount where organizationId=campus.org AND channel AND status=1 AND credentialRef IS NOT NULL`（真实独立账户）。
2. **池 < 2** → 退化：本校 `credentialRef` 账户优先；无真实账户则回 P1（本校任一启用账户/缺失抛错），payee=本校。
3. **池 ≥ 2** → 均衡选择（优先级）：
   a. `opts.payeeAccountId` 人工指定（下单可强制覆盖）→ 校验同 org + status=1 + 命中即用；
   b. 本校自有真实账户**优先自收**（无往来款最干净），除非已触限额；
   c. 否则按 **实收最低优先**（查当月各账户 `Σ Payment.price status=10` 升序）+ **限额削峰**（跳过当日/当月已达 `dailyLimitCents`/`monthlyLimitCents` 的账户）+ **人工权重 `weight`**（同分按权重降序）。
4. 选中后 payee 三字段照 P1 落库；下单用该账户 `credentialRef` + 带 accountId 的 notify_url（P1 链路不变）。
- **纯函数化** `pickRotationAccount(pool, stats, opts)` 抽出便于单测；DB 统计查询与算法分离。
- dev 验证：同 org 造 2 真实账户，断言「实收低者优先」「触限额跳过」「权重生效」「人工指定覆盖」「本校优先自收」「跨 org 不入池」。

## 14. P2-B 跨实体清分台账 `InterEntitySettlement`（新表 + migration）

> ⚠️ 与已有 `FranchiseSettlement`（M3.1 加盟分润，**跨 org**，加盟商欠 HQ royalty）维度不同、不复用：本表是**同一 org 内 B 法人代 A 法人收款产生的往来款**（B 实收了本属 A 的钱，B 欠 A），纯资金归位、无分润。借鉴其月结+状态机模式。

```prisma
model InterEntitySettlement {
  id             String   @id @default(cuid())
  organizationId String?  @db.VarChar(50) // 轮换边界（payer/payee 必同 org）
  // 往来双方（均为真实独立法人=campus）
  payeeCampusId  String   // 实际收款方（代收方，B：钱进它账户）
  oweToCampusId  String   // 应归属方（记账方，A：order.campusId，B 欠 A）
  // 关联凭证（一笔支付一条；退款冲销另起反向条目）
  paymentId      String?
  direction      Int      @default(1) // 1=代收（B 欠 A）  -1=退款冲销（A 退回 B）
  amountCents    Int      // 该笔往来款金额（= Payment.price）
  channel        String   @db.VarChar(30)
  periodMonth    String   @db.VarChar(7) // 结算月 YYYY-MM（按 successTime）
  status         Int      @default(1) // 1=待结 2=已确认 3=已结清 4=争议
  settledAt      DateTime?
  note           String?  @db.VarChar(500)
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
  @@index([organizationId, periodMonth, status])
  @@index([payeeCampusId, oweToCampusId, periodMonth])
  @@index([paymentId])
  @@map("inter_entity_settlements")
}
```
- **写入触发**：支付成功（`status→10`）的回调/对账 hook 内，若满足 §11.2 清分触发条件（两真实独立法人 + 同 org + payee≠记账）→ 写 direction=1 一条。退款成功 → 写 direction=-1 冲销条（金额负向，关联同 paymentId）。**幂等**：按 `(paymentId, direction)` 唯一，重复回调不重复记（沿用 P3-2 乐观锁思路）。
- **RLS**：`inter_entity_settlements` 纳入 M2.6 deny-by-default（三处表清单同步，见步骤2教训）。
- **月结视图**：按 (payer, payee, month) 聚合净额；UI 财务页新增「跨法人往来款」tab（HQ/super_admin 可见，加盟仅本 org）+ 标记结清/争议（复用 FranchiseSettlement 状态机交互模式）。
- migration：仅 `CREATE TABLE inter_entity_settlements` + RLS policy，零回填。

## 15. P2 验证清单（逐条勾）

- [ ] **C** dev 造 payee≠记账 已支付单：记账口径归 A、实收口径归 B、差额=净代收，记账营收报表数字一字未变
- [ ] **A** 同 org 2 真实账户：实收低者优先 / 触限额跳过 / 权重生效 / 人工指定覆盖 / 本校优先自收 / 跨 org 不入池 / 池<2 退化回 P1
- [ ] **A** 当前 prod 退化验证：HQ 9 NULL 账户 → 池=0 → 行为==P1（本校自收，零清分）
- [ ] **B** 代收写 direction=1、退款写 -1 冲销、`(paymentId,direction)` 幂等、跨 org 永不写
- [ ] **B** RLS 三处表清单同步 + 无上下文 deny + org 互不可见
- [ ] migration 落库 + `db:check-drift` 三方绿 + tsc 0 错
- [ ] P3-1/P3-2 + P1 回归不破（verify-callback-money / verify-merchant-payment）

## 16. P2 实施步骤（开工跟踪）

1. [x] **P2-C 双口径报表**（零 migration）✅：`getCashReceiptDualView`（同一批在账 Payment status∈{5,10} 双维度聚合，总额恒等）+ 挂进 `getRevenueDaily` 返回 + 营收日报页「实收现金流」视角卡（记账营收/实收现金/净往来，hasCrossPayee 时高亮）+ `verify-cash-receipt-dual-dev.mts` 9/9（450==450 自洽 + A 含被代收 + B 含代收 + net ±300 + 记账口径不受 payee 影响）+ tsc 0 错。
2. [x] **P2-A 轮换算法**（无 migration）✅：`lib/payment-rotation.ts` 纯函数 `pickRotationAccount`（本校优先自收→实收最低+限额削峰+权重）+ 改 `resolvePayeeAccount` 池化（真实独立账户 credentialRef≠null 入池）/退化（池<2 回 P1 本校自收）/人工指定（跨 org 红线守卫）+ `loadAccountStats` 当月/当日实收 + `verify-payment-rotation-dev.mts` 13/13（纯函数6 + 端到端7：pool=0/1 退化等价 P1、本校优先自收、代收、人工指定、跨 org 抛错+不入池）+ tsc 0 错。
   - [x] **下单入口 opts.payeeAccountId UI 接入收尾**（2026-06-11）✅：4 个 create 函数（订单/定金 × 微信/支付宝）加 `opts?:{payeeAccountId}` 透传给 `resolvePayeeAccount` + 微信/支付宝 route schema 收 `payeeAccountId` + 新增 `listPayeeAccountCandidates`（真实独立账户池，池<2 返空）+ `GET /api/payments/payee-accounts`（orders:write，RLS 锁本 org）+ 主力 `components/payment-dialog.tsx` 加「选择收款账户」步骤（**数据驱动 UI 退化**：候选≥2 才出现选择器，默认「自动轮换」，当前 prod 池<2 → 选择器不显示零 UX 变化）。`verify-payee-candidates-dev.mts` 8/8（pool≥2 候选+isBookingCampus / channel 隔离 pool<2 空 / NULL 不入池 / 跨 org 不入池 / orgScope 越权空）+ rotation/清分/双口径/回调金额全回归绿 + tsc 0 + eslint 0 error。遗留死代码 `orders/[id]/payment-dialog.tsx`（无人引用）不动。
3. [x] **P2-B 清分台账** ✅：
   - **schema + migration**：`InterEntitySettlement` 新表（migration `20260611101420`）。**关键修订**：原 `@@unique([paymentId, direction])` 单 paymentId 无法承载「一笔支付多次部分退」→ 加 `refundId String? @unique`，代收行（direction=1，paymentId 非空/refundId=null）按 paymentId 幂等、冲销行（direction=-1，paymentId=null/refundId 非空）按 refundId 幂等，NULL 在 PG unique 中互不相等天然兼容；dev 手动回滚两条 migration 行 + 重迁（不动 prod 镜像数据）。
   - **RLS**：migration `20260611101500` 纳入 M2.6 deny-by-default（ENABLE+FORCE+org_isolation 两段式）；三处清单同步（rls-shadow-audit / monitor-organization-null / prisma-rls-context.RLS_TABLE_MODELS）；DB 实测 relrowsecurity=t / relforcerowsecurity=t / policy 在位。
   - **写入 helper**（独立模块 `lib/inter-entity-settlement.ts`，避 payment↔refund 服务循环依赖）：`recordInterEntitySettlement`（四道账实一致守卫：有记账校区 + payee≠记账 + 同 org + credentialRef 非空 → upsert direction=1）+ `reverseInterEntitySettlement`（仅当存在代收行才按 refundId upsert direction=-1）。
   - **支付 hook**：online 3 个 status→10 推进点接 record（微信回调 / 支付宝回调 / mock 支付）。**offline 明确划出范围**（Codex stop-review 抓到的死代码）：线下现金/转账凭证无 payee 账户模型，系统无从得知钱实际进了哪个法人账户，`createOfflinePayment` 不设 payeeAccountId/payeeCampusId → 守卫①/④ 恒拦截；强行让 offline 走轮换会捏造微信商户当 payee = 假账。offline 一律按本校自收（P2-C 双口径已用 `payeeCampusId ?? bookingCampus` 兜底归本校）。未来支持 offline 代收需先加「实收法人」录入字段。
   - **退款 hook**：5 个退款执行点接 reverse（审批拒退 / 对账金额不符退 / 按期退 / 整单退 / 通用确认退）。
   - **月结视图**：`getInterEntitySettlementView` 按 (periodMonth, 代收方, 记账方) 聚合 grossCharge/grossReversal/netOwed → 挂进 `getRevenueDaily` → 营收日报页「跨实体清分台账」卡（空表显示「无跨法人代收」）。
   - **验证**：`verify-inter-entity-settlement-dev.mts` 20/20（真实代收/本校自收/跨org/NULL凭证 四守卫 + 登记幂等 + 全额退冲销 + 部分退两条 + 冲销幂等 + 非代收无冲销 + 月结聚合 netOwed=150）。tsc 0 错 + db:check-drift 绿 + P2-C/P2-A 回归全绿 + cron catalog sync 绿。
4. [x] **prod 部署 + 验证**（2026-06-11）✅：commit `9eae7bd`。**零窗口手法**（lessons #272）：superuser psql 经 ssh stdin 灌入 2 个 migration SQL（建表 `inter_entity_settlements` 5 索引 + RLS ENABLE/FORCE/policy org_isolation）→ sha256 算 checksum 手动登记 `_prisma_migrations` → ssh-deploy（BUILD_ID `1pu294JbEOzOCKwjMq8Nt`，`migrate deploy` 见「76 migrations / No pending」跳过，5 容器全 Healthy + PROBE 清白）。
   - **prod 数据驱动退化实测验证**：① 清分表 0 行 + relrowsecurity=t ② **关键发现**：加盟「神木校区」org 有 2 校区（新村 SHENMUXINCUN / 黄庄 SHENMUHUANGZHUANG）各配微信/支付宝，credentialRef 非空（拼音占位）→ 该 org 轮换池**结构上 ≥2 激活**。但容器内**无任何 `MERCHANT_*` per-merchant 凭证注入** → 占位 ref 在 getConfig 处抛错 → 在线支付下单即被挡 → 永远走不到 status→10 → **无法产生清分**（清分 hook 仅 status→10 触发）。③ HQ org 9 校区全 NULL ref → getConfig(null) 回退全局印象城真凭证（在位）→ 池=0 退化 P1 本校自收 → 零清分。⟹ **全 prod 唯一可在线收款路径=HQ 退化态，零清分；加盟占位下游挡死。数据驱动退化坐实，零假账。** 神木 pool≥2 是「credentialRef IS NOT NULL 含占位」的结构性激活，被 getConfig 下游 100% 拦截（与 P1 行为一致：P1 本校占位账户同样 getConfig 抛错）。真凭证（印象城正式化/体育中心）接入后清分才对真实账户生效。
   - **Codex stop-review 加固（同日二次部署，commit `da3ee8a`，BUILD_ID `b13XyNfKshzAHDTbz9fNP`）**：人工指定收款账户服务端原只校验「存在+同channel+status=1+同org」，未复核「来自真实候选池」→ 客户端可构造任意同 org 账户（含 NULL 共享全局账户）绕过池成员规则致 payeeCampusId 错位/未来假清分。修复：`resolvePayeeAccount` 池计算提前 + 人工指定追加 `pool.length>=2 && pool.some(id 命中)` 复核（隐含 credentialRef 非空）。`verify-payment-rotation` 加 ①b/⑧ 守卫断言全绿；prod chunk grep「不在可选收款账户池内」确认上线。lessons #274 沉淀「客户端选项 ID 服务端须按权威池复核」。
   - **Codex adversarial-review 加固（第三轮）**：① **[high] 限额硬约束**——`pickRotationAccount` 原按「已收 ≥ 限额」剔除（99/100 仍能再收 50），改为把本次金额纳入 `已收 + 本次 > 限额` 才剔除（`resolvePayeeAccount` 加 `amountCents` 参数，4 个 create 入口透传 order.payPrice/deposit.amount）；全触限额时原兜底退回本校继续收款（= 把限额失败变无约束收款），改为**明确抛错**「所有收款账户均已达限额」。② **[medium] 月结落窗**——`getInterEntitySettlementView` 原按 `createdAt` 过滤会把延迟回调/补记台账归错月，改为按业务期间 `periodMonth`（"YYYY-MM" 字典序=时间序，区间端点 toISOString().slice(0,7) 与写入侧同 UTC 口径）。verify-payment-rotation 加金额边界（60+50>100 排除 / 60+40=100 不超可用）+ ⑨ 全触限额抛错断言全绿。③ **[Codex stop-review 补刀] 人工指定也受限额硬约束**——manual-override 分支原只验池成员、未验金额限额，抽 `accountHasCapacity` 纯函数（轮换筛选 + 人工指定单一真理源），人工指定账户超限同样抛错；verify 加 ⑩ 人工指定已达限额账户抛错。**残留并发越限**：限额是路由时按已付清统计的软上限（新建单 status=0 不计入），高并发同 org 可小幅越限——需 in-flight 预占/行锁，但会把锁持有到外部支付 API 调用期（反模式），**列为真账实接入前置（印象城正式化时随预占机制一并做）**，退化期（池=0/限额全 NULL）零触发。lessons #275 沉淀。
   - 文档更新见本步。
