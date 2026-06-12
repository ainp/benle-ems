# 支付凭证管理流程（多商户 P2）

> 面向运维/财务管理员。讲清「一个校区从拿到独立商户号，到系统能用它收款并轮换清分」的端到端流程，以及 sops 加密到底在管什么、怎么操作不踩坑。

## 0. 三个对象必须分清（整套设计的基石）

| 对象 | 存在哪 | 谁管 | 存什么 |
|---|---|---|---|
| **收款账户记录** `MerchantAccount` | 数据库 / 系统设置→校区管理→收款账户 | 管理员（页面） | 只存**引用名** `credentialRef`，**绝不存密钥** |
| **凭证实体** `MERCHANT_{ref}_*` | sops 加密的 env + VPS `certs/` | 运维（sops） | 真正的商户号 / 密钥 / 私钥文件 |
| **轮换 / 清分** | 运行时 `resolvePayeeAccount` | 系统自动 + 人工开关 | 决定每笔钱实际进哪个法人 |

**铁律**：`credentialRef` 留空 = 回退「全局商户」（目前=印象城旗舰=珠海法人那套全局凭证）。
**绝不能让 A 校区借用 B 校区的 `credentialRef`** —— 否则 A 的钱进了 B 的法人户头 = 账实不符。

## 1. credentialRef 解析规则（路线 A：sops，永不入库）

`src/lib/wechat-pay.ts` / `src/lib/alipay.ts` 的 `getConfig(credentialRef?)`：

- **提供 `credentialRef`（=校区拼音，如 `YINXIANGCHENG`）** → 读 `MERCHANT_{ref}_*` 系列环境变量。
- **未提供** → 回退全局 `WECHAT_PAY_*` / `ALIPAY_*`。

各渠道需要的 8 个 key：

| 渠道 | key | 形态 |
|---|---|---|
| 微信 | `MERCHANT_{ref}_WECHAT_MCH_ID` | 商户号（10 位） |
| 微信 | `MERCHANT_{ref}_WECHAT_API_KEY_V3` | APIv3 密钥（32 位） |
| 微信 | `MERCHANT_{ref}_WECHAT_SERIAL_NO` | 证书序列号（40 位） |
| 微信 | `MERCHANT_{ref}_WECHAT_APP_ID` | 公众号/小程序 AppID |
| 微信 | `MERCHANT_{ref}_WECHAT_PRIVATE_KEY_PATH` | **私钥文件路径**（如 `/app/certs/apiclient_key.pem`） |
| 支付宝 | `MERCHANT_{ref}_ALIPAY_APP_ID` | 应用 AppID |
| 支付宝 | `MERCHANT_{ref}_ALIPAY_PRIVATE_KEY` | **inline base64 字符串**（非文件） |
| 支付宝 | `MERCHANT_{ref}_ALIPAY_PUBLIC_KEY` | **inline base64 字符串**（非文件） |

> ⚠️ 微信私钥是**文件**（`readFileSync` 读路径），支付宝私钥/公钥是**单行 base64 字符串**直接写进 env。两者形态不同，别搞混。

## 2. sops + age 是什么、在管什么

```
明文真理源（永不入 git）          加密留痕（入 git）                  运行时
/opt/ems/.env.production.local  ──encrypt──▶  .env.production.local.enc   docker env_file 注入
  （VPS 上）                          ▲                （本地+git，灾备/审计）       （容器内）
                                      │
                                age 密钥对解密
                          ~/.config/sops/age/keys.txt
```

- **age 主密钥**（本地）：`~/.config/sops/age/keys.txt`，绑定 lvjinjian@gmail.com。
- **`.sops.yaml`**（repo 根）：规则——凡 `.env.*.local` 都用这把 age 公钥加密。
- **真理源 = VPS 那份明文**。`deploy.sh` **绝不 scp 覆盖它**（lessons #168 曾因此清空 30 个 prod 密钥）。
- 本地 `.enc` 只是 git 留痕/灾备，**不参与运行时注入**。

一句话：页面里填的 `YINXIANGCHENG` 只是一个**名字（指针）**；真正的密钥在 VPS 的 `.env.production.local` 里以 `MERCHANT_YINXIANGCHENG_*` 命名存着，sops 只负责把这份明文加密成 `.enc` 存进 git。

## 3. 新增一个校区独立商户 —— 完整 6 步

```
① 商务侧：该校区法人去微信支付/支付宝商户平台开户，拿到 mch_id / API密钥 / 商户证书
        ↓
② 运维侧(sops)：在 VPS /opt/ems/.env.production.local 写 8 个 MERCHANT_{REF}_* 真实值
        微信私钥 → 上传 apiclient_key.pem 到 VPS /opt/ems/certs/{ref}_apiclient_key.pem
                  （PRIVATE_KEY_PATH 指向容器内 /app/certs/{ref}_apiclient_key.pem）
        支付宝私钥/公钥 → 单行 base64 直接写进 env
        ↓ 用 scripts/merchant-cred.sh template {REF} 生成正确写值命令（杜绝 ${} 字面量）
③ 校验：scripts/merchant-cred.sh verify {REF}   # 三层防字面量校验
        ↓
④ 加密留痕：scripts/merchant-cred.sh encrypt    # 拉 VPS 明文加密成本地 .enc，git 提交
        ↓
⑤ 部署生效：./deploy.sh prod（重建 app-claude，env_file 注入 MERCHANT_{REF}_*）
        ↓
⑥ 系统设置侧(DB)：系统设置→校区管理→该校区「收款账户」→ 微信/支付宝两行填 credentialRef={REF}
        ↓
自动激活：同集团同渠道 credentialRef 非空账户 ≥2 且轮换开关=开 → 轮换+清分自动开启；否则本校自收
```

## 4. ⚠️ 字面量陷阱（lessons #276/#277/#278 —— 务必读）

历史上踩过 4 轮的坑：在 VPS 用 heredoc 写 `MERCHANT_X_WECHAT_MCH_ID="${WECHAT_PAY_MCH_ID}"`，
若 heredoc 没展开 `${}`，写进去的是**字面量** `${WECHAT_PAY_MCH_ID}` 而非真实值。

三个**假绿**来源（必须全部避开）：
1. **检测正则漏引号**：`=\${` 匹配不到带引号的 `="${...}"`。检测要覆盖 `=v` / `="v"` / `='v'`。
2. **容器 printenv 假绿**：docker compose 会对 `env_file` 里的 `${VAR}` **做插值**，容器里看是真实值，但**文件里是字面量**。必须验**文件层**。
3. **只验工作树不验终态**：真正的交付物是 git 提交的 `.enc`，要 `git show HEAD:.env.production.local.enc | sops -d` 验。

**正确写值方式**：先 `source` 环境再用 `printf '%s'` 落值，绝不依赖 heredoc 展开。
`scripts/merchant-cred.sh template` 已封装正确写法；`verify` 已封装文件层+运行时双校验。

## 5. 轮换与人工开关（P2-A）

- **轮换池** = 同集团（Organization）+ 同渠道 + status=1 + `credentialRef` 非空的真实独立账户。
- 池 **≥2 且开关=开** → 自动轮换（本校优先自收 → 实收最低均衡 → 限额削峰 → 权重）。
- 池 **<2 或开关=关** → 退化本校自收，不产生跨法人清分（账实一致）。
- **人工开关**：系统设置→校区管理→收款账户弹窗顶部，按「集团+渠道」生效，仅超级管理员可调。
  关闭后即使池≥2 也强制本校自收，人工指定收款账户一并失效。
  存储：`SystemConfig` key=`rotation_enabled.{orgId}.{channel}`，默认开（无配置=开，保持历史行为）。

## 6. 常用命令速查

```bash
# 解密查看 git 里提交的凭证（终态铁证）
git show HEAD:.env.production.local.enc | SOPS_AGE_KEY_FILE=~/.config/sops/age/keys.txt sops --input-type dotenv --output-type dotenv -d

# 列出已配的所有 credentialRef
./scripts/merchant-cred.sh list

# 生成某校区的写值命令模板（在 VPS 粘贴执行）
./scripts/merchant-cred.sh template ZHUHAI

# 三层校验某校区凭证（不打印密钥值，只验长度/是否字面量）
./scripts/merchant-cred.sh verify ZHUHAI

# 拉 VPS 明文加密成本地 .enc 留痕
./scripts/merchant-cred.sh encrypt
```
