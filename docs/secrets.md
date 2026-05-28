# 敏感数据管理手册

业界通用三层防御 + sops/age 加密入 Git 实现。

## 0. 总体架构

```
┌──────────────────────────────────────────────────────────────┐
│  Git 仓库（团队可读）                                          │
│  ├─ .env.development              ← 占位符模板，可提交        │
│  ├─ .env.production               ← 占位符模板，可提交        │
│  ├─ .env.development.local.enc    ← sops 加密版本，可提交     │
│  ├─ .env.production.local.enc     ← sops 加密版本，可提交     │
│  ├─ .sops.yaml                    ← 加密规则 + 公钥列表        │
│  └─ src/lib/env.ts                ← zod 启动期强校验           │
└──────────────────────────────────────────────────────────────┘
       ↓ 不提交（.gitignore）
┌────────────────────────────────┐  ┌────────────────────────────┐
│ 本地 mac                       │  │ VPS /opt/ems/              │
│ .env.development.local         │  │ .env.production.local      │
│ .env.production.local          │  │   ⚠️ 一次性人工 scp        │
│   chmod 600                    │  │   chmod 600                │
│ ~/.config/sops/age/keys.txt    │  │   deploy.sh 永不覆盖       │
│   ⚠️ 备份到 Google PM          │  │                            │
└────────────────────────────────┘  └────────────────────────────┘
```

## 1. 三层防御

### Layer 1：模板层（`.env.<env>`）
- 提交 Git
- 列全所有字段 + 每行注释来源
- 真实值用 `<PLACEHOLDER>` 或 `MOCK_*`
- **严禁**任何真实密钥

### Layer 2：实例层（`.env.<env>.local`）
- 不提交 Git（gitignore 已配）
- 本地 + VPS 各自一份（互不同步）
- 必须 `chmod 600`（仅 owner 可读）

### Layer 3：运行时校验（`src/lib/env.ts`）
- zod schema 启动期 parse
- 必填缺失 + prod 关键缺失双层校验
- 缺则直接 throw，容器 crash 暴露问题（INSTRUCTIONS §6.2）
- Edge/Client runtime 访问 `env.X` 用 Proxy 拦截，防 secret 编译进 client bundle

## 2. sops + age 操作手册

### 加密（admin）

修改 `.local` 后重新加密提交：

```bash
./deploy.sh dev encrypt          # → .env.development.local.enc
./deploy.sh prod encrypt         # → .env.production.local.enc
git add .env.*.local.enc
git commit -m "chore(secrets): rotate xxx"
git push
```

### 解密（任何成员）

```bash
./deploy.sh dev decrypt          # → 还原 .env.development.local
./deploy.sh prod decrypt         # → 还原 .env.production.local
```

### sops 直接编辑（透明加密）

```bash
sops .env.production.local.enc   # → vi 打开明文 + 保存自动重加密
```

## 3. 新成员 onboard 流程

### 新成员侧

```bash
# 生成自己的 age 密钥对
age-keygen -o ~/.config/sops/age/keys.txt
chmod 600 ~/.config/sops/age/keys.txt

# 拷贝 public key 发给 admin
grep "public key" ~/.config/sops/age/keys.txt
# 输出形如：# public key: age1xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

### admin 侧

```bash
# 1. 编辑 .sops.yaml 把新人 public key 加到所有 creation_rules 的 age 列表
vi .sops.yaml

# 2. re-key 现有加密文件（让新人 key 也能解开）
sops updatekeys .env.development.local.enc
sops updatekeys .env.production.local.enc

# 3. 提交
git add .sops.yaml .env.*.local.enc
git commit -m "chore(secrets): add <name> to age recipients"
git push
```

### 新成员

```bash
git pull
./deploy.sh dev decrypt
./deploy.sh prod decrypt   # （如有 prod 权限）
```

## 4. age private key 备份（关键）

**丢失 = 所有 .enc 文件永久解不开**（不可恢复）。

| 备份方式 | 推荐度 |
|---------|--------|
| **Google Password Manager**（已选） | ⭐⭐⭐ 当前方案 |
| 物理 USB + 家里保险柜 | ⭐⭐ 备用 |
| iCloud Keychain Secure Note | ⭐⭐ 备用 |
| 纸质打印 + 保险柜 | ⭐ 紧急回滚 |

### Google Password Manager 备份步骤

1. 本地终端跑（不要在共享屏幕跑）：
   ```bash
   cat ~/.config/sops/age/keys.txt
   ```
   会看到 3 行，第 3 行 `AGE-SECRET-KEY-1XXX...` 是 private key。

2. 打开 https://passwords.google.com → 新建条目：

   | 字段 | 填什么 |
   |------|--------|
   | 网站/应用 | `ems.ben-le.cn` |
   | 用户名 | `sops-age-master-key` |
   | 密码 | `AGE-SECRET-KEY-1XXX...`（第 3 行完整字符串） |
   | 备注 | 生成日期 + public key + "丢失=所有 .env.\*.local.enc 永远解不开" |

3. 跨设备同步验证：iPhone Safari/Chrome 能搜到这条记录即生效。

**永远不要**：
- ❌ 邮件发送 private key
- ❌ Slack/微信发送 private key
- ❌ 上传到任何 cloud drive 未加密目录

## 5. 应急流程：密钥泄露 rotate

### 5a. age master key 泄露

**最严重**：所有 .enc 都被泄露同等于明文。

```bash
# 1. 生成新 age key
mv ~/.config/sops/age/keys.txt ~/.config/sops/age/keys.txt.compromised
age-keygen -o ~/.config/sops/age/keys.txt

# 2. 备份新 private key 到 Google Password Manager（覆盖旧条目 sops-age-master-key）
cat ~/.config/sops/age/keys.txt   # 拷贝第 3 行 AGE-SECRET-KEY-1...，立刻覆盖到 https://passwords.google.com

# 3. 把旧 .sops.yaml 的 public key 替换为新的
grep "public key" ~/.config/sops/age/keys.txt
vi .sops.yaml   # 替换 age: 列表里的 master key

# 4. 用旧 key 解密所有 .enc → 用新 key 重加密
SOPS_AGE_KEY_FILE=~/.config/sops/age/keys.txt.compromised sops -d .env.production.local.enc > .env.production.local
SOPS_AGE_KEY_FILE=~/.config/sops/age/keys.txt.compromised sops -d .env.development.local.enc > .env.development.local
./deploy.sh dev encrypt
./deploy.sh prod encrypt

# 5. 删旧 key 文件
shred -u ~/.config/sops/age/keys.txt.compromised   # mac: rm -P

# 6. 提交
git add .sops.yaml .env.*.local.enc
git commit -m "chore(secrets): emergency rotate age master key (compromised)"
```

### 5b. 业务密钥（微信支付/支付宝/七牛）泄露

业务密钥 rotate 不影响 sops/age：

```bash
# 1. 第三方平台后台 rotate 该密钥（微信商户号/支付宝控制台/七牛 portal）
# 2. 拿到新密钥后
sops .env.production.local.enc   # 透明编辑，改对应字段
# 3. 提交
git add .env.production.local.enc
git commit -m "chore(secrets): rotate qiniu access key"
git push
# 4. 部署
./deploy.sh prod ssh-deploy   # 注意：W5 后 ssh-deploy 不传 env，需先人工 scp
scp .env.production.local deploy@ems.ben-le.cn:/opt/ems/.env.production.local
ssh deploy@ems.ben-le.cn 'chmod 600 /opt/ems/.env.production.local'
./deploy.sh prod ssh-deploy
```

## 6. 升级路径（中期 roadmap）

| 当前 | 下一步 | 触发条件 |
|------|--------|---------|
| L1+L2 sops+age | Doppler / Bitwarden CLI / 1Password CLI | 团队 ≥5 人 |
| 七牛 AK/SK dev+prod 共用 | 申请七牛 IAM 子账号 dev 独立 | 任何七牛密钥泄露事件 |
| 微信支付 dev 完全 mock | 申请微信支付服务商测试号 | dev 需端到端验证支付场景 |
| age 单 master key | 多人 share key 或硬件 key (YubiKey) | 团队 ≥3 人持有 prod 解密权 |

## 7. 安全审计 checklist

定期（建议每季度）跑一遍：

- [ ] `git log --all --diff-filter=A -- "*.local"` 确认从未提交过 .local（应 0 结果）
- [ ] `cat ~/.config/sops/age/keys.txt | head -3 | tail -1` 取 public key 行，与 Google PM 备注里记录的 public key 比对一致
- [ ] `ssh deploy@ems.ben-le.cn 'stat -c %a /opt/ems/.env.production.local'` 应输出 600
- [ ] `docker exec app-claude printenv | grep -E "PAY|ALIPAY|QINIU"` 确认值非 MOCK_* 不为空
- [ ] `cd /opt/ems && grep -E "WECHAT_PAY|ALIPAY" .env.production.local | wc -l` 应 ≥10
- [ ] 检查七牛/微信支付控制台的"安全日志"是否有非预期访问

## 8. 参考链接

- sops 官方文档: https://github.com/getsops/sops
- age 官方文档: https://github.com/FiloSottile/age
- INSTRUCTIONS §6 敏感数据规范: ../INSTRUCTIONS.md
- lessons.md 相关教训: #76 / #168
