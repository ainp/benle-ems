# 生产从头重迁 + dev 完整镜像 Runbook（双账户上线）

> **适用场景**：迁移工具发生重大改动后，按既有 SOP「代码改动从头重迁；dev 须 prod 完整镜像」——
> 把 prod 从头重置重迁（含七牛云 / Meili / Redis），再把 prod 完整 data-only 镜像复制到 dev。
>
> **触发示例（2026-06-18）**：双账户重构（课时账户按 `学生 × 顶级品类 × 常规课/假期课` 拆分，归账逻辑烧进迁移 06m/06n/08a）已合并 main；同时 dev 被 `seed.ts` 的 50 个测试校区污染，需治本对齐 prod。
>
> **本轮更新（2026-06-20 晚，其他课程纳入双账户三桶 +「正规课→常规课」改名；commit af7cdf3）**：
> - **决策④恢复三桶**：`DUAL_ACCOUNT_LEGACY_ROOT_NAMES` 加回「【历史】其他课程」——英文/中文/其他课程三桶统一双账户规则（rolling+春/秋→常规课，暑/寒→假期课）。06m/08a/06n/06p 靠该常量驱动，归账逻辑零改自动生效。
> - **A5 断言已随三桶更新**（见 §A5）：其他课程现【有】accountType（非 NULL）。dev 三桶实测：其他课程 819 行归账（常规 144/假期 675）、双账户 root=3、Layer2 更新 21169/新建 3670/弃用 8008。
> - **`dev-rehearsal-remigrate.sh` mount 陷阱已修**：bind mount 环境跳过 `rm + docker cp`（防 `rm -rf /app/prisma/seed-data` 透 mount 删本地 seed-data）。
>
> **本轮更新（2026-06-20，count 修复 + L2 自包含；lessons #319/#320）**：
> - **L2 双账户课时池重建已纳入 `migrate-all` 全局后置阶段**（05x 段之后自动 spawn `patch_rebuild_dual_account_pool`，更新~20764/新建~3639/弃用~7625）——从头重迁天生含 Layer2，**不再需要 06p 回填、也不需手动跑 patch**（见 §6.4）。
> - `patch_rebuild_dual_account_pool` 的 `seasonTag` 已修为从 period `seasonYear_season`/`_Y` 构造（原用 oi.seasonTag→多季订单新建 holiday 账户 seasonTag=NULL→accountType↔seasonTag 不一致）。
> - `wipe-qiniu-bucket.mjs` 已健壮化（HTTPS + CHUNK 200 + 重试），解决 db-reset 七牛 batch 5s timeout（见 §6.1）。
> - **改迁移代码后 dev 彩排已脚本化**：`scripts/dev-rehearsal-remigrate.sh` 一键（绕 seed.ts 污染），见 §3.5。
>
> 关联：`scripts/dev-rehearsal-remigrate.sh`、`scripts/remirror-dev-from-prod.sh`、`deploy.sh`、`scripts/wipe-qiniu-bucket.mjs`、`tasks/plan_dual_account.md`、lessons #319/#320

---

## 0. 安全边界与铁律

- **prod 数据是迁移产物**：从旧库 MySQL 迁来，重迁可完整重建，因此「从头重置重迁」在本工程语境下是合法的标准操作（区别于普通 SaaS 生产库绝不可 reset）。
- **全程「先备份后破坏」**：每个破坏性步骤前自带 pg_dump（A2 步骤 1 → `/opt/ems/backups/`、A4 首 dept、B1 → `/tmp/`）。
- **凭证只从环境变量读**：prod superuser 密码绝不进命令行 / shell history；`.env.production.local` 在 VPS 加载，本地需要时从 `.env.test.local` / 解密文件读。
- **不可逆操作**：A2 清空 DB + **七牛云对象**（文件删除不可逆）。执行前确认下方「关键说明 §6.1」。

---

## 1. 分工

| 步 | 命令 / 动作 | 交互? | 由谁执行 |
|---|---|---|---|
| 阶段 0 | tsc + 合并 main + push | 否 | Claude（已完成） |
| A1 | `./deploy.sh prod ssh-deploy` | 否 | **用户终端** |
| **A2** | **`./deploy.sh prod db-reset`** | **是**（`YES` / `WIPE-QINIU` / admin 密码×2） | **用户终端** |
| A3 | prod 系统设置 UI 导入各城市学校字典 | UI | **用户** |
| A4 | `npx tsx scripts/migrate-legacy/migrate-all.ts --apply --prod` | 否 | **用户终端** |
| A5 | `verify-dual-account-migration.ts --prod` + gate | 否（只读） | Claude |
| A6 | 重启 `app-claude` | 否 | **用户终端** |
| B1 | `bash scripts/remirror-dev-from-prod.sh` | 否 | Claude |
| B2 | dev verify + 登录验收 | — | Claude 跑 / **用户验收** |

> 约定：所有 **prod 写入命令**由用户在自己终端执行（看实时输出、完全掌控、可随时 Ctrl-C）；Claude 给每步可直接 copy-paste 的命令、分析回贴的输出、判断是否继续。

---

## 2. 前置检查清单（开工前逐项确认）

- [x] `npx tsc --noEmit` → 0 错
- [x] `refactor/dual-account` → `main` 合并（merge `617d720`）+ `git push origin main`
- [ ] 本地能 SSH 到 VPS：`ssh deploy@ems.ben-le.cn "echo ok"`（A1 传镜像、A4/A5 连库都依赖）
- [ ] 本地 Docker 在运行（A1 要 build `linux/amd64` 镜像）
- [ ] VPS `/opt/ems/.env.production.local` 完整（30+ 密钥；曾因整文件 scp 覆盖被清空——lessons #168，部署前务必确认非空且权限 600）
- [ ] A4/A5 连 prod 所需 `PROD_DIRECT_URL` / superuser 凭证在 env 就绪（不写 shell history）
- [ ] **admin 初始密码已定** = `.env.test.local` 的 `ADMIN_PASS`（≥8 位；这样 dev 镜像后手动登录与验证脚本 `adminPass()` 一致）
- [ ] **各城市学校字典文件已备好**（A3 在 UI 导入；涉及城市：珠海 / 武汉 / 西安 / 榆林 / 神木 等 15 校区所在城市）

---

## 3. 阶段 0 · 本地（已完成 ✅）

```bash
npx tsc --noEmit                       # 0 错
git checkout main
git merge --no-ff refactor/dual-account # merge 617d720
git push origin main                    # 88964bc..617d720
```

---

## 3.5 阶段 0.5 · dev 彩排（改了迁移代码必做，lessons #320）

**铁律**：改迁移代码（`05_orders` / `migrate-all` / `patch_*` / `seed-data` / schema 守卫）后，**先 dev 完整从头重迁验证、全绿再动 prod**。完整彩排比轻量验证（只跑某一步）更能暴露端到端缺陷——本轮即靠它抓出 L2 `seasonTag` bug（767 例），避免直接污染 prod。

`deploy.sh dev db-reset` 用 `seed.ts`（污染 50 测试校区），**不能**用于彩排。已脚本化绕过：

```bash
bash scripts/dev-rehearsal-remigrate.sh
# 7 步：dump字典 → migrate reset --skip-seed → ems_app密码 → seed-prod骨架 → 还原字典 → 清idmap → migrate-all dev
# 跑完按提示校验：
npx tsx scripts/verify-dual-account-migration.ts   # 双账户 12/0 + accountType↔seasonTag 一致
npx tsx scripts/verify-dual-account-gate.ts        # gate 指标=0
```

- 前置：本地 `prisma/seed-data` 存在（git tracked，丢失先 `git restore prisma/seed-data`）；`.env.test.local` 有 `ADMIN_PASS`。
- dev 字典由脚本自动 `pg_dump`/restore 保留（dev-only 便利，prod 仍 UI 手工导）。
- dev 彩排是【独立重迁】（cuid 与 prod 不同）；最终 dev=prod 字节级镜像仍靠**阶段 B**（remirror prod→dev）。彩排只为验证「编排器从头重迁产出正确」。

---

## 4. 阶段 A · prod 上线 + 从头重迁

### A1 · 部署双账户代码到 prod 〔用户终端〕

```bash
./deploy.sh prod ssh-deploy
```

- **动作**：本地 build `linux/amd64` 镜像（含双账户代码 + migration）→ 导出 tar → rsync 传 VPS → `docker load` → 远程 `prisma migrate deploy`（应用 `20260617022349_add_dual_account_type`，加 `accountType` / `rootCategoryId` 两列）→ seed-prod.cjs 幂等 → 重启容器 → 健康门禁。
- **影响**：非破坏性（只加列 + 换代码，现有数据不动）；prod 短暂重启（几十秒）。
- **耗时**：约 5–15 分钟。
- **门禁/验收**：输出中应见 migration `20260617022349_add_dual_account_type` 被 apply；末尾健康门禁全部 Healthy。
- **失败回滚**：健康门禁不过会中止；上一版镜像 tar 保留在 VPS，可 `docker load` 回滚。
- ⚠️ 因为 A2 马上要 `migrate reset` 全清，A1 加的列/数据无所谓；A1 的唯一目的是让 prod 容器镜像**带上双账户 migration**，A2 才能重建出含双账户列的 schema。

### A2 · 重置 prod（DB + 七牛 + Meili + Redis）〔用户终端 · 交互〕

```bash
./deploy.sh prod db-reset
```

**7 步（脚本自动顺序执行），3 处需你输入**：

1. 备份当前 DB → `/opt/ems/backups/ems-before-reset-<时间戳>.sql.gz`
2. 七牛 bucket dry-run（仅列对象数）
3. `prisma migrate reset --force --skip-seed`（删全表 + 重跑全部 migration，含双账户列）+ 重设 `ems_app` RLS 角色密码
   - 3b. 显式清空 `school_dicts` + `campus_schools`（字典由 UI 管理，迁移/seed 不灌）
4. 七牛 wipe（**输入 `WIPE-QINIU` 二次确认**，prod bucket 自动带 `--i-know-this-is-prod`）
5. Meilisearch 删全部索引
6. Redis `FLUSHDB`（清 BullMQ 队列 + repeat scheduler）
7. 同步本地最新 seed 到容器 → 跑 `seed-prod.cjs`（**输入 admin 初始密码两遍，不回显**）

**你的三处输入**：
- `确认重置生产？输入 YES 继续:` → 输 `YES`
- `输入 WIPE-QINIU 确认:` → 输 `WIPE-QINIU`
- `请输入 admin 初始密码（至少8位）:` → 输 **`.env.test.local` 里的 `ADMIN_PASS` 值**（两遍）

- **结果**：prod = 空业务数据 + seed-prod 干净骨架（HQ org / 角色 / admin / 课程级别字典 / 课程目录 / 优惠政策）+ 双账户 schema；七牛/Meili/Redis 全空。
- **失败回滚**：用步骤 1 的备份 `gunzip -c <备份> | docker exec -i postgres-claude psql -U <user> -d <db>` 恢复。
- **⚠️ 步骤 7 密码两次不一致 / seed 中途失败的补救（lessons #325）**：此时库已 reset 干净但 seed-prod **一行没跑**（`err` 在调用 seed 之前）→ prod 纯空库。**不能用 `./deploy.sh prod seed` 补**——`cmd_seed`（deploy.sh:262）跑 `node seed-prod.cjs` 不传 `ADMIN_INITIAL_PASSWORD`，seed-prod.cjs 在 admin 不存在时 `exit(1)`。**正解：重跑整个 `./deploy.sh prod db-reset`**（幂等，七牛已空 wipe 秒过、库已空 reset 幂等）。**密码用复制粘贴避免手输错**：另开终端 `grep '^ADMIN_PASS=' .env.test.local` 看值，输入/确认两处都粘贴同一值。

### A3 · 导入各城市学校字典〔用户 · UI〕

- prod 系统设置 → 学校字典 → 按城市导入（你以前做过的流程）。
- **为什么是 A4 的硬前置**：`03_students` 按城市匹配 `SchoolDict`，且有 `minSchoolHits` 门禁（命中 < 基线会回滚）；字典空则迁移在学生阶段失败。
- 涉及城市覆盖 15 校区：珠海 / 武汉 / 西安 / 榆林 / 神木 等。

### A3.5 · 清空所有旧 prod idmap〔必做前置 · 否则 A4 FK 失败〕

```bash
D=scripts/migrate-legacy/_idmap
mkdir -p "$D/_stale_$(date +%Y%m%d-%H%M%S)_prod"
mv "$D"/*.prod.json "$D"/*.prod.d*.json "$D"/_stale_*_prod*/ 2>/dev/null   # 两种命名都要移！
ls "$D"/*.prod*.json 2>/dev/null && echo "⚠️ 仍有残留" || echo "✅ prod idmap 已清空"
```

- **为什么**：db-reset 清空了 prod **库**，但本地 `_idmap/*.prod*.json`（上次迁移的旧 id 映射）还在。`migrate-all` 的 `loadGlobalUserMap`/`loadGlobalStudentMap`（`lib/etl.ts` regex `^phase\.prod(\.d\d+)?\.json$`）会合并这些旧映射 → `04_marketing` 等阶段的 `createdById` 命中**已被清空的旧 user newId** → `follow_ups_createdById_fkey` FK 违反（本次 2026-06-18 实战踩坑，lessons #316）。
- **⚠️ 致命陷阱**：glob `*.prod.json` **只匹配无 dept 后缀的**，漏掉 `*.prod.d113.json`~`d127.json`（带 dept 后缀的旧映射）。必须**两种命名都移**（`*.prod.json` + `*.prod.d*.json`）。
- 移到 `_stale_*` 子目录即可（`readdirSync` 不递归，`loadGlobalMap` 看不到）；可逆。
- 🛡 编排器兜底（lessons #321）：`01_org_campus` 已补 `aliveById` 幽灵防御（idmap 命中但行已消失 → 回退 create，不再 "No record found" 崩）。但**本步仍必做**——01 兜底只护 campus，02/03 等其他阶段的陈旧映射仍会致 FK 违反（`follow_ups_createdById_fkey` 等）。

### A4 · 全量重迁 15 校区〔用户终端〕

```bash
# 1) 开 SSH 隧道（prod PG，本地 15432→VPS 21432）。⚠️ 必加 keepalive，否则 `ssh -f -N` idle 会断（lessons #321 反复踩）
ssh -f -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -L 15432:127.0.0.1:21432 -p 22 deploy@ems.ben-le.cn
#   （报 "Address already in use" = 隧道已开，忽略；若旧隧道 stale → `lsof -ti:15432 | xargs kill` 后重开）
set -a; source scripts/migrate-legacy/.prod-tunnel.env; set +a   # 载入 PROD_DIRECT_URL

# 2) 全链重迁（约 20 分钟）
npx tsx scripts/migrate-legacy/migrate-all.ts --apply --prod
```

- **动作**：编排器按 dept 顺序串行迁移全部 15 校区（org/校区 → 用户 → 学生 → 教室 → 产品目录 → 订单 → 课时 → 班级 → 借读 sweep → 总部员工收口 → 退课收尾）。**双账户归账已烧进 06m/06n/08a**，重迁数据天生带 `accountType` / `rootCategoryId`。
- **备份**：首个 dept 的首阶段自动整库 pg_dump（migrate-campus 默认行为）。
- **断点续跑**：中途失败（如隧道瞬断 #264）→ `--from-dept=<N>` 从断点续；借读补迁单独 `--sweep-only --apply --prod`。
- **预期**：15/15 校区绿；catalog 目录建一次后各 dept 复用。
- ⚠️ **不需要 06p 回填**——06p 是「prod 不重置、增量补列」方案；从头重迁时归账由迁移本身完成。

### A4.5 · 旧 CDN 章/签名 re-host 到七牛〔用户终端〕（持久化，用户决策 2026-06-20）

```bash
./deploy.sh prod rehost-files               # 实际执行（章 10 + 签名 ~7959 → 七牛）
# ./deploy.sh prod rehost-files --dry-run    # 可选：仅 HEAD 探测可达性
```

- **动作**：scp `scripts/rehost-legacy-files.cjs` → prod 容器 → `node` 直跑（用 prod 容器七牛凭据 + `DIRECT_URL` superuser 绕 RLS 扫全量）。下载旧 CDN 章/签名 → 上传七牛 → 回写 `campus.contractSealUrl` / `agreement.signatureUrl` 为 `/api/file/{key}`。
- **范围**：仅**公章 + 合同签名**；**课程图 `picUrl` / 头像 `avatar` 不动**（留旧 CDN，plan Part E TODO）。新系统新建对象（含课程图）本就走七牛。
- **为什么必须**：迁移只把 URL 指旧 CDN（寿命未知）。本步持久化到自有七牛，使新系统**从七牛读、不依赖旧系统存活**。re-host 后 DB=`/api/file/{key}`，`/api/file` 路由签发七牛私有 URL。
- **并发/重试**：并发 4 + GET 重试 3 次（旧 CDN 高并发限流；dev 实测降并发后 100% 成功 7959/7959）。幂等只扫 http 外链，失败可重跑补残量。
- **预期**：`[公章] 已收编 10` + `[签名] 完成：成功收编 ~7959 / 剩余 http 外链 0`。
- ⚠️ 失败不阻塞主流程（URL 仍指旧 CDN 可用），但**应跑到剩余=0**再认为持久化完成。
- ⚠️ 本步用 prod **容器内**七牛凭据/DB（不走 15432 隧道），30-40 分钟内 15432 隧道会 idle 断 → **A5 前需重开隧道**（带 keepalive，lessons #321）。

### A5 · 校验 prod〔Claude · 只读〕

```bash
npx tsx scripts/verify-dual-account-migration.ts --prod
npx tsx scripts/verify-dual-account-gate.ts --prod        # 活跃历史 ClassHour 命中现行品类=0 闸门
```

- 断言：**三桶（英文/中文/其他课程）归账正确**；周边(63) 课时账户经 `ROOT_CAT_COURSE_NAME` 并入「其他课程」一并归账；其他课程 暑/寒→假期课、春/秋/全年(`_Y`)→常规课；仅不命中三桶的极少数（无品类/纯实物等）→ `accountType=NULL`；常规/假期池分离；隔离风险=0、反向一致性=0。
- 期望：全绿（参照 prod 实测：`verify-dual-account-migration` 12/0、gate 闸门=0、Layer2 root=3、常规 16258/假期 8608；章 10+签名 7964 搬七牛、课程图 34 留旧 CDN、`/api/file` 读 200 image/jpeg）。
- ⚠️ **连 prod 的两种姿势**（lessons #321）：A4.5 后 15432 隧道常已 idle 断，且 zsh `ssh` 是 wrapper function（`_kaku_wrapped_ssh` 非交互失效）。最稳：① 重开隧道（keepalive）跑上面两个 verify；② 文件/DB 抽查用 `/usr/bin/ssh deploy@ems.ben-le.cn "docker exec -i postgres-claude psql ..."`（容器内直查，**不依赖隧道**）；`/api/file` 读用 `/usr/bin/ssh ... "docker exec app-claude node -e 'fetch(...)'"`。

### A6 · 重启刷白名单缓存〔用户终端〕

```bash
ssh deploy@ems.ben-le.cn "docker restart app-claude"
```

- **为什么**：双账户白名单 `SystemConfig` 应用内缓存 TTL 5 分钟；重启立即生效。
- 之后 prod smoke：登录 admin、看校区只剩真实校区、抽查学生课时按正规/假期分账户展示。

---

## 5. 阶段 B · prod → dev 完整镜像

### B1 · data-only 镜像〔Claude〕

```bash
bash scripts/remirror-dev-from-prod.sh
```

- **6 步**：① 整库备份当前 dev → `/tmp/dev-backup-<时间戳>.sql.gz` ② 从 prod 导出 data-only（排除 `_prisma_migrations`）③ 生成 dev TRUNCATE 表清单 ④ `session_replication_role=replica` 禁 FK + TRUNCATE 全表 + 载入 prod 数据 ⑤ 校验关键表计数 ⑥ 完成（保留 dev 兜底备份）。
- **要点**：data-only 保留 dev 本地 schema（已含双账户列，与 prod 部署后一致）；排除 `_prisma_migrations`（不回退 dev migration 状态）。
- **失败回滚**：`gunzip -c /tmp/dev-backup-<时间戳>.sql.gz | docker compose -f docker-compose.dev.yml exec -T postgres-claude psql -U <user> -d <db>`。

### B2 · dev 校验 + 验收〔Claude 跑 / 用户验收〕

```bash
npx tsx scripts/verify-dual-account-migration.ts          # dev（无 --prod）
```

- **用户登录验收**：用户名 `admin` / 密码 = `.env.test.local` 的 `ADMIN_PASS`；
  - 校区下拉**只剩真实迁移校区**（无东莞东城 / 深圳龙华等 50 个 seed 测试校区）；
  - 学生课时页按常规课 / 假期课分账户展示；班级带品类 + 账户徽标。

---

## 6. 关键说明

### 6.1 七牛清空的影响（已与用户确认接受）
迁移工具**不重传文件**到七牛。A2 清空 bucket 后，历史合同 PDF / 作业附件等链接将失效；这些文件重迁后不存在，需要时由系统重新生成（下单生成合同 PDF 等）。

**七牛 wipe 卡住排查（lessons #320）**：A2 步骤 4 的 `node scripts/wipe-qiniu-bucket.mjs` 在**本地**跑、连七牛公网 API。
- **症状 ①** `ResponseTimeoutError ... remoteAddress: 198.18.x.x`：本地代理（Clash/Surge）**fake-ip 模式劫持**七牛域名 → 黑洞超时。修：代理 `dns.fake-ip-filter` + `DIRECT` 规则放行七牛域名后缀 `qbox.me / qiniuapi.com / qiniu.com / qiniup.com / qiniucs.com / qnssl.com / clouddn.com`；`nslookup rs-z2.qbox.me` 应回真实 IP（非 198.18.x.x）。
- **症状 ②** `remoteAddress` 已是真实 IP 但 `POST /batch` 仍 5s timeout：旧版 1000-op 单批 POST > urllib 内置 5000ms。**已在脚本修复**（`useHttpsDomain=true` + CHUNK 200 + 每批重试 3 次），现版本无此问题。
- 第二轮起七牛通常已空（迁移不传文件）→ wipe 列 0 对象秒过。

### 6.2 学校字典由 UI 管理（决策 2026-06-02）
迁移 / seed **不灌字典**；db-reset 显式清空 `school_dicts` / `campus_schools`。字典由用户在系统设置 UI 干净导入维护，故 A3 是人工前置步骤。

### 6.3 admin 密码一致性
A2 输入的 admin 初始密码 = `.env.test.local` 的 `ADMIN_PASS`。dev 镜像（B1）会把 prod 的 admin 行复制过来，因此 dev 登录密码 = 该值，与验证脚本 `adminPass()` 读取的值一致，手动 / 自动验证统一。

### 6.4 为什么不需要 06p / 不需手动跑 L2 patch（2026-06-20 更新）
`06p_backfill_account_type.ts` 是「prod 不重置、仅 UPDATE 两个新列」的增量回填方案。从头重迁时归账由迁移 06m/06n/08a 在写入时完成，故跳过 06p。

**Layer2 账户池重建（按订单期权威重建 ClassHour，解「游离钱包 / 缺账户」偏差）现已纳入 `migrate-all` 全局后置阶段**（05x 之后自动 spawn `patch_rebuild_dual_account_pool`）——从头重迁一条龙天生含 Layer2，**无需事后手动跑 patch**。这是 lessons #320 的核心修复：patch 的修复逻辑若只在 patch、没进编排器，从头重迁会静默丢失（曾致学生课时余额偏少 6.7 万）。A5 校验 `verify-dual-account-migration --prod` 应 12/0，且 L2 patch 再 dry-run = 0 改动（自包含证明）。

---

## 7. 回滚预案速查

| 出问题的步 | 回滚手段 |
|---|---|
| A1 部署 | 健康门禁不过自动中止；VPS 保留上一版镜像 tar，`docker load` 回退 |
| A2 reset 后 | `/opt/ems/backups/ems-before-reset-*.sql.gz` 恢复整库 |
| A4 重迁中断 | 首 dept 自带 pg_dump；`--from-dept=<N>` 续跑 / `--sweep-only` 补借读 |
| B1 镜像 | `/tmp/dev-backup-*.sql.gz` 恢复 dev |

---

## 8. 最终验收清单

- [ ] A5：`verify-dual-account-migration --prod` + gate 全绿
- [ ] prod 校区只含真实迁移校区，无 seed 测试校区
- [ ] prod 学生课时正规/假期分账户、订单/班级归账正确
- [ ] B2：dev verify 全绿
- [ ] dev 校区下拉只剩真实校区（50 个 seed 测试校区消失）
- [ ] dev 可用 `admin` / `.env.test.local:ADMIN_PASS` 登录
- [ ] dev 双账户 UI（学生课时 / 建班 / 选班）正常
