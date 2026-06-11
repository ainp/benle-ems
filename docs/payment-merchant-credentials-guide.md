# 各校区在线支付凭证接入指南（收款账户多商户化 P1）

> 适用：为某个校区接入**真实的**微信支付 / 支付宝商户凭证。
> 关联代码：`src/lib/wechat-pay.ts`、`src/lib/alipay.ts`、`src/services/merchant-account.service.ts`、`src/services/finance-payment.service.ts`、`prisma/schema.prisma`（`MerchantAccount`）。
> 关联方案：`tasks/plan_payment_multi_merchant.md`、`MEMORY.md` 支付多商户化条目。

---

## 1. 核心模型：收款账户 ⟂ 记账归属（两条独立的轴）

| 轴 | 含义 | 由谁决定 | 是否可变 |
|---|---|---|---|
| **记账归属** | 营收算谁的、业绩、报表、加盟分润 | `order.campusId`（报名校区） | **永远不变** |
| **收款账户** | 钱实际进哪个微信/支付宝商户 | `MerchantAccount`（按校区+渠道选） | 可与报名校区不同（P2 轮换） |

- **法人 = 校区**：每校区一个独立法人公司。
- **轮换/代收边界 = Organization**：
  - HQ（本乐总部，`direct`）org 内多个直营法人可互相代收（同 org 合法）。
  - 每个加盟商各自一个 org。
  - **org 之间永不跨**——加盟商资金/收入绝对隔离（与 M2.6 RLS 边界一致）。

下单时 `Payment` 记录会落 3 个 payee 字段：`payeeAccountId` / `payeeCampusId` / `payeeOrgId`，与记账用的 `order.campusId` 互不干扰。

---

## 2. 凭证解析机制（代码事实，务必理解）

每个 `MerchantAccount` 有一个 `credentialRef` 字段（**校区拼音大写**，如 `TIYUZHONGXIN`）。下单时按它取凭证：

```
credentialRef = NULL  →  读全局 env（WECHAT_PAY_* / WECHAT_APP_ID、ALIPAY_*）
credentialRef = "XXX" →  读 MERCHANT_XXX_WECHAT_* / MERCHANT_XXX_ALIPAY_*
                          ⚠️ 缺对应 env → 直接抛「配置不完整」错误，绝不回退全局
```

> **「缺则抛错、不回退」是资金安全的关键**：保证一个校区指定了自己的 ref 后，若 sops 还没配它的凭证，宁可支付报错挡下，也**绝不会把它的钱误收进全局（印象城）账户**。

凭证（私钥/APIv3 密钥）**绝不进数据库**，只进 sops 加密的 env（路线 A）。DB 里只存 `credentialRef`（key 名）。

---

## 3. env 键清单

### 3.1 微信支付 `MERCHANT_{REF}_WECHAT_*`

| env 键 | 含义 | 来源 |
|---|---|---|
| `MERCHANT_{REF}_WECHAT_MCH_ID` | 商户号 | 微信商户平台 |
| `MERCHANT_{REF}_WECHAT_API_KEY_V3` | APIv3 密钥 | 商户平台→API 安全 |
| `MERCHANT_{REF}_WECHAT_SERIAL_NO` | 商户证书序列号 | 商户平台→API 证书 |
| `MERCHANT_{REF}_WECHAT_PRIVATE_KEY_PATH` | **私钥文件路径**（容器内） | `apiclient_key.pem`，见 §3.3 |
| `MERCHANT_{REF}_WECHAT_APP_ID` | 关联的公众号/小程序 appid | 微信公众平台 |
| `MERCHANT_{REF}_WECHAT_NOTIFY_URL` | 可选，一般不填 | 下单时按 accountId 动态生成 |

### 3.2 支付宝 `MERCHANT_{REF}_ALIPAY_*`

| env 键 | 含义 |
|---|---|
| `MERCHANT_{REF}_ALIPAY_APP_ID` | 支付宝应用 AppID |
| `MERCHANT_{REF}_ALIPAY_PRIVATE_KEY` | 应用私钥（**字符串**，单行 PEM 内容） |
| `MERCHANT_{REF}_ALIPAY_PUBLIC_KEY` | 支付宝公钥（**字符串**） |

> 微信私钥是**文件**（路径）；支付宝私钥/公钥是 **env 字符串**。区别勿混。

### 3.3 微信私钥文件挂载机制

- `docker-compose.prod.yml:203`：`- /opt/ems/certs:/app/certs:ro`（VPS 目录只读挂进容器）。
- 现有全局私钥：VPS `/opt/ems/certs/apiclient_key.pem` → 容器 `/app/certs/apiclient_key.pem`。
- **新校区私钥**：把该校区的 `apiclient_key.pem` 上传到 VPS `/opt/ems/certs/{REF}_apiclient_key.pem`，则 env 写 `MERCHANT_{REF}_WECHAT_PRIVATE_KEY_PATH=/app/certs/{REF}_apiclient_key.pem`。

### 3.4 env 注入机制（关键：MERCHANT_* 如何进容器）

`docker-compose.prod.yml` 的 app-claude **同时**用两种 env 来源：
- `environment:` 段：逐一**显式声明**的键（DATABASE_URL、WECHAT_PAY_* 等），值由 `${VAR}` 从命令行 `--env-file` 插值。
- `env_file: - .env.production.local`：把该文件**全部**键注入容器。

> ⚠️ **为什么必须有 env_file**：`docker compose --env-file` 命令行参数只用于 compose 文件内 `${VAR}` **插值**，**并不会把这些变量传进容器**。容器实际收到的 env = `environment:` 段（显式枚举）+ `env_file:`（全量）。动态命名的 `MERCHANT_{REF}_*` 不可能在 `environment:` 段预先枚举完，**只能靠 `env_file` 注入**。
> 此项是 P1 上线时补的（`docker-compose.prod.yml` app-claude 的 `env_file`）。**缺它会导致新增的 `MERCHANT_*` 凭证写进 `.env.production.local` 也不进容器，`getConfig` 报「配置不完整」**。

- **优先级**：同名键 `environment:` 覆盖 `env_file:` → 现有显式键行为完全不变；`env_file` 只补充未声明的 `MERCHANT_*` 等键。
- **约束（重要）**：`env_file` 的值是**字面值、单行**（不支持 `${}` 插值、不支持多行）。所以：
  - 支付宝 `MERCHANT_{REF}_ALIPAY_PRIVATE_KEY` / `_PUBLIC_KEY` 必须写成**单行**（去掉 PEM 头尾与换行，只留 base64 主体，与现有全局 `ALIPAY_PRIVATE_KEY` 同格式）。
  - 微信私钥走**文件路径**（`PRIVATE_KEY_PATH` → §3.3），不受单行限制。

---

## 4. SOP：为一个校区接入真实凭证（以「体育中心校区」为例，REF=`TIYUZHONGXIN`）

> 前提：该校区的 `MerchantAccount`（微信+支付宝）已存在（P1 已为全 15 校区建好）。本流程只做「填真实凭证 + 切 ref」。

**① 收齐凭证**
- 微信：商户号、APIv3 密钥、证书序列号、`apiclient_key.pem` 私钥文件、关联 appid。
- 支付宝：AppID、应用私钥、支付宝公钥。

**② 上传微信私钥文件到 VPS**
```bash
scp apiclient_key.pem deploy@ems.ben-le.cn:/opt/ems/certs/TIYUZHONGXIN_apiclient_key.pem
ssh deploy@ems.ben-le.cn 'chmod 644 /opt/ems/certs/TIYUZHONGXIN_apiclient_key.pem'
```

**③ 在 sops 加密 env 里加键**（本地 `.env.production.local` 或 sops 加密源，按你的密钥管理流程）
```
MERCHANT_TIYUZHONGXIN_WECHAT_MCH_ID="..."
MERCHANT_TIYUZHONGXIN_WECHAT_API_KEY_V3="..."
MERCHANT_TIYUZHONGXIN_WECHAT_SERIAL_NO="..."
MERCHANT_TIYUZHONGXIN_WECHAT_PRIVATE_KEY_PATH="/app/certs/TIYUZHONGXIN_apiclient_key.pem"
MERCHANT_TIYUZHONGXIN_WECHAT_APP_ID="..."
MERCHANT_TIYUZHONGXIN_ALIPAY_APP_ID="..."
MERCHANT_TIYUZHONGXIN_ALIPAY_PRIVATE_KEY="..."
MERCHANT_TIYUZHONGXIN_ALIPAY_PUBLIC_KEY="..."
```

**④ 同步 env 到 VPS 并重启**（让容器加载新 env）
> ⚠️ 不要用 `scp` 覆盖 VPS 的 `.env.production.local`（lessons #168 事故根因）。在 VPS 上**追加**新键到现有文件（或走 sops 解密落地流程）。前置：app-claude 已配 `env_file: - .env.production.local`（§3.4），所以新键写入该文件后会**自动注入容器**，无需逐键改 compose。然后重建容器加载新 env：
```bash
# 仅当 compose 文件本身有更新时才同步它（绝不 scp .env.production.local）
scp docker-compose.prod.yml deploy@ems.ben-le.cn:/opt/ems/docker-compose.prod.yml
ssh deploy@ems.ben-le.cn 'cd /opt/ems && docker compose -f docker-compose.prod.yml --env-file .env.production --env-file .env.production.local up -d app-claude'
```
> **验证 env 真进了容器**（最容易踩的坑）：
> ```bash
> ssh deploy@ems.ben-le.cn 'docker exec app-claude printenv | grep MERCHANT_TIYUZHONGXIN_WECHAT_MCH_ID'
> ```
> 有输出才算注入成功，否则停下检查 `env_file`/键名，别急着切 ref。

**⑤ 在后台 UI 切 credentialRef**
系统设置 → 收款账户 → 找到「体育中心校区-微信 / -支付宝」→ 编辑 → credentialRef 填 `TIYUZHONGXIN` → 保存。
（也可 SQL：`UPDATE merchant_accounts SET "credentialRef"='TIYUZHONGXIN' WHERE "campusId"='<体育中心id>';`）

**⑥ 验证**
- 该校区下单 → 选微信支付 → 出二维码（说明 `getConfig('TIYUZHONGXIN')` 取到凭证、预下单成功）。
- 查库：`Payment.payeeAccountId` = 体育中心账户、`Payment` 落库正常。
- 扫码付 ¥0.1 → 回调走 `/api/payments/wechat/notify/{accountId}` → `Payment.status` 推进 → 财务对账可见。

**⑦ 回滚**（凭证有误时）
把该校区 credentialRef 改回 `NULL`（暂回退全局，仅限 HQ 校区可这么做，见 §5），排查 env 后重来。

---

## 5. 🚨 跨 org 红线（不可逾越）

**加盟商校区的 `credentialRef` 绝不可为 `NULL`。**

原因：`NULL` 会回退到全局凭证（当前 = 印象城旗舰，属 HQ org）。一旦加盟商校区有真实付款，钱会**进 HQ 账户** = 跨法人公司代收 → 资金归属错乱 + 税务/法律问题（加盟商与 HQ 是互不隶属的独立公司）。

- ✅ 加盟商正确状态：`credentialRef = 自己拼音`（如 `WUHANZHONGNAN`）。在 sops 配好自己的凭证前，支付会被「配置不完整」挡下——**这是预期的保护，不是 bug**。
- ✅ HQ 内校区之间可临时 `NULL`（共用印象城凭证 = 同 org 代收，合法），记账归属仍各自正确。

---

## 6. 当前 prod 凭证状态与路线图（2026-06-11）

全局 env（`WECHAT_PAY_*` / `ALIPAY_*`）= **印象城旗舰校区**的真实商户凭证。

| 校区 | org | 目标 credentialRef | 凭证来源 | 能否收款 |
|---|---|---|---|---|
| 印象城旗舰 | HQ | `NULL`（或正式化为 `YINXIANGCHENG`） | 全局=自己 | ✅ |
| 体育中心 | HQ | `NULL` | 全局（印象城，HQ 内代收） | ✅ 试运营 |
| 东莞/中珠/南朗/吉大/斗门井岸/斗门珠峰/湾仔沙 | HQ | `NULL` | 全局（印象城，HQ 内代收） | ✅（暂） |
| 武汉中南/西安曲江/榆林高新/神木新村/神木黄庄/东莞星河城 | 各加盟商 | **各自拼音**（挡下） | sops 待配 | ⛔ 等各自真凭证 |

**路线图**：
1. **（短期）** 体育中心 + 印象城用全局凭证试运营，与旧系统同步跑。
2. **（待办）** 加盟商 6 校区 `credentialRef` 由 `NULL` 切各自拼音（恢复隔离）。
3. **（按需）** 印象城正式化为 `YINXIANGCHENG`（sops 把全局值复制为 `MERCHANT_YINXIANGCHENG_*`，再切 ref；切前必须先配好 env，否则 HQ 主力支付会挂）。
4. **（逐校）** 各校区陆续按 §4 接入自己真实凭证。
5. **（P2）** 同 org 内按权重/限额自动轮换收款账户做营收均衡（`MerchantAccount.weight`/`dailyLimitCents`/`monthlyLimitCents` 字段已预留）。

### 校区拼音对照（建议统一命名）
| 校区 | REF | 校区 | REF |
|---|---|---|---|
| 印象城旗舰 | `YINXIANGCHENG` | 武汉中南 | `WUHANZHONGNAN` |
| 体育中心 | `TIYUZHONGXIN` | 西安曲江 | `XIANQUJIANG` |
| 东莞 | `DONGGUAN` | 榆林高新 | `YULINGAOXIN` |
| 中珠 | `ZHONGZHU` | 神木新村 | `SHENMUXINCUN` |
| 南朗 | `NANLANG` | 神木黄庄 | `SHENMUHUANGZHUANG` |
| 吉大 | `JIDA` | 东莞星河城 | `DONGGUANXINGHECHENG` |
| 斗门井岸 | `DOUMENJINGAN` | | |
| 斗门珠峰 | `DOUMENZHUFENG` | | |
| 湾仔沙 | `WANZAISHA` | | |

---

## 7. 回调机制（多商户密钥定位）

微信回调 body 的 `resource` 是 AES-256-GCM 密文，明文里没有商户号 → 无法用统一地址反查密钥。解法：**下单时给每个商户下发带 accountId 的 notify_url**。

- 下单：`createWechatPayment` 用 `buildPaymentNotifyUrl('wechat', accountId)` 生成 `.../api/payments/wechat/notify/{accountId}`。
- 回调：路由 `/api/payments/{channel}/notify/[accountId]` 按路径定位该账户的 `credentialRef` → 取对应凭证验签/解密 → `handleWechatNotify(data, accountId)` 再校验 `payment.payeeAccountId === accountId`。
- **旧路由 `/api/payments/{channel}/notify`（无 accountId）保留**：兼容上线前存量订单的回调（走全局凭证），不会 404。

---

## 8. 常用操作

| 操作 | 方式 |
|---|---|
| 新建收款账户 | 系统设置→收款账户→新增（或 service `createMerchantAccount`） |
| 切换某校区凭证 | 改该账户 `credentialRef` + 配好对应 sops env |
| 停用账户 | 改 `status=0`（下单时 `resolvePayeeAccount` 找不到 status=1 会报「未配置收款账户」） |
| 删除账户 | 仅当无 `Payment` 引用；有引用必须改「停用」（service 已守卫） |
| 排错「配置不完整」 | ① `docker exec app-claude printenv \| grep MERCHANT_{REF}` 确认 env 真进容器（没进→查 §3.4 `env_file`）② 键名是否齐全 ③ 微信私钥文件是否已挂到容器 ④ 支付宝密钥是否单行（§3.4） |
| 排错「未配置收款账户」 | 该校区缺对应渠道 status=1 的 `MerchantAccount` |
