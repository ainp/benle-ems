# 第一轮数据迁移 — 总结与归档（为「真正迁移」备料）

> 创建：2026-06-05　视角：DBA + Backend Architect
>
> **第一轮定位**：本轮迁的不是「最终交付」，而是真实库的一个**纵切片**，目的有二——
> ① 调研旧系统（芋道/yudao MySQL）→ 新系统（Next.js+Prisma+PG 多租户）的迁移路径，
>    沉淀**方法与工具**，使未来「一个指令迁一个校区」成立；
> ② 用旧系统真实数据驱动新系统功能开发（迁移驱动开发，见 `plan_data_migration.md §0`）。
>
> **本文档是第一轮的 capstone**：把散落在 lessons #213~#252 与 4 份 plan/SOP 里的成果收口为
> 「成果盘点 + 可复现方法论 + 未来真正迁移 playbook + 工具索引」。细节不重复，只给指针。

---

## 1. 第一轮成果盘点（prod 实际状态）

**覆盖**：旧库全部 15 个实体校区已迁入 prod，构成 **6 租户**（`campus-config.ts` 是单一真相源）：

| org | type | dataOwnership | 校区（dept） | 备注 |
|---|---|---|---|---|
| **HQ** | direct | hq_only | 珠峰114·井岸113·湾仔沙117·中珠115·印象城119·吉大116·体育中心118·南朗121·东莞120 | 9 直营共用总部 org |
| WHZN | franchise | franchisee_only | 武汉中南122 | 首加盟·首双租户 |
| XAQJ | franchise | franchisee_only | 西安曲江123 | 三租户 |
| YLGX | franchise | franchisee_only | 榆林高新126 | 四租户 |
| **SM** | franchise | franchisee_only | 神木黄庄124 + 神木新村125 | 五租户·**一 org 多加盟校区**（同加盟商两校区共享 org） |
| DGXHC | franchise | franchisee_only | 东莞星河城127 | 六租户·复用同城直营东莞字典 |

**每校区迁入层**（A 类全自动 + B 类人工备料，见 §3）：组织/校区 → 用户角色（业务反推）→
学生+学校关联 → 营销线索/跟进/到访 → 转介绍 → 产品目录（全局，仅首迁建）→ 教室 →
订单/期/合同 → 支付/定金 → 课时余额（作期初）。
**第一轮不迁、Phase 8（2026-06）已补迁**：班级/排课/考勤（新增 08a-08f 六阶段，全 15 校区 prod 上线，见 plan_p8_teaching.md）。**仍不迁**：家长 member_user 微信绑定（投产后家长自绑）。

**端到端验证**：每校区编排器内置门禁（归属/唯一性/RLS 可见性/金额不变量/periodRemains 对账）
全绿；加盟校区另跑 `p3_tenant_isolation.ts` 验跨租户双向不可见。

---

## 2. 工具集归档索引（未来真正迁移直接复用，勿重写）

> 目录结构与快速命令见 `scripts/migrate-legacy/README.md`；详细架构见 `plan_migration_toolkit.md`；
> 一键流程见 `sop_campus_migration.md §9`。下面只列「未来一条指令迁一个校区」的最小操作面。

| 资产 | 路径 | 角色 |
|---|---|---|
| 校区配置单一源 | `campus-config.ts` | ★ 新校区先在此加一条（deptId/priceTier/franchise/orgCode/city/minSchoolHits[/noiseOnly]） |
| 一键编排器 | `migrate-campus.ts` | ★ `--list` 预览 / `--apply` 执行 / `--from` 断点续跑 / `--prod` 投产 |
| ETL 框架 | `lib/etl.ts` | dry-run/idmap/RLS 门禁/pg_dump/`--dept`/`--skip-backup` |
| 加盟隔离验证 | `p3_tenant_isolation.ts` | 跨租户双向不可见断言（恒回滚，零残留） |
| 10 写库阶段 | `01_org_campus.ts`…`06m_class_hours.ts` | 全部 `--dept=N` 参数化 |
| B 类备料工具 | `03b_build_school_alias.ts` / `_explore/build_reviewed_zhuhai.ts` / `06b_build_course_merge.ts` | 学校别名草稿→复核→产物；课程合并 |
| 复核三件套（每校区） | `school_review_filled.d<N>.csv` / `school_review_discard.d<N>.csv` / `school_alias_reviewed.d<N>.csv` | 前二为**输入层（人工回写）**，后者为**产物（脚本生成，勿手改）** |

**理想终态命令**（已成立，B 类备料就绪后）：
```bash
# 1) campus-config.ts 加一条  2) 备 B 类数据（学校别名复核 + 字典）  3) 一键：
npx tsx scripts/migrate-legacy/migrate-campus.ts --dept=N --apply            # dev 预演
npx tsx scripts/migrate-legacy/p3_tenant_isolation.ts --dept=N              # 加盟才需
npx tsx scripts/migrate-legacy/migrate-campus.ts --dept=N --prod --apply    # 投产（首阶段自动 pg_dump）
```

---

## 3. 方法论：A 类全自动 vs B 类人工备料（真正迁移的真实边界）

第一轮最重要的结论：**工具可全覆盖、可一键，但每个新校区有不可消除的「业务数据备料」前置**——
这是数据本质，不是工具缺陷。把它讲透，未来才能「一条指令」。

- **A 类（纯结构参数化，零人工）**：org/users/marketing/referrals/classrooms/orders/payments/class_hours。
  换校区只需 `--dept=N`。
- **B 类（校区特定业务数据，每校区一次性人工）**：
  - **学校别名复核**（最耗人工，见 §4）——把旧库脏校名映射到 SchoolDict 规范名。
  - **学校字典 SchoolDict**——新城市需用户先经 **UI 导入**（字典 = UI 单源铁律，见 §5；同城已有字典则复用，如 127 复用 120 东莞字典）。
  - **产品目录**——仅首迁建全局 catalog（路线 X 归档旧 SKU + 建在售目录）；后续校区共享，无需再建。
  - **priceTier**——各校区标准/优惠档由业务方拍板，写入 config。

---

## 4. 学校别名复核「做透」SOP（第一轮打磨成熟的核心方法）

旧库校名是拼音缩写/全拼/中文简称/QS·ZW 噪声占位的混杂体。复核是把它们映射到规范字典的人工环节，
第一轮从 d114（51 条）一路做到 d127，沉淀出可复现闭环：

1. **生成草稿**：`03b_build_school_alias --dept=N` → 拼音首字母/全拼/真子序列/跨 level 兜底匹配 + 噪声丢弃。
2. **人工复核回写输入层**（铁律，见 lessons #238/#243）：
   - 接受/改正 → 写 `school_review_filled.d<N>.csv`（note=`review:filled` 接受 / `review:fix` 改正）。
   - 歧义无法可靠判定 → 写 `school_review_discard.d<N>.csv`（宁缺毋滥，留作未匹配，不误配）。
   - **绝不手改产物 `reviewed.d<N>.csv`**——它由 `build_reviewed_zhuhai.ts --dept=N` 从 filled/discard 重新生成；
     手改会被下次重跑覆盖、成果不可复现、产物与输入漂移。
3. **裁决三分法**（lessons #243）：对每条 `auto:cn_contains` 列同 level 竞争候选 → 选错=改正 / 歧义=放弃 / 选对=接受。
   裸数字校名（一/二/三小）**优先匹配校区所在行政区**版本，写明区名的才跨区。
4. **prod 投产硬门禁**：reviewed 表任何非注释行含 `auto:` 子串即被编排器拒绝（lessons #229）——
   auto 项必须经人工抽查后搬进 filled（转 `review:filled`），投产前自检
   `grep -v '^#' reviewed.dN.csv | grep -c 'auto:'` 必须 = 0。
5. **退化门禁 minSchoolHits**：取 dev 实测命中 × ~0.9，拦「别名表/字典退化导致命中骤降还静默通过」。
   prod 守卫：`minSchoolHits<=0` 直接拒绝（强制 dev 标定后回填），唯一例外是 `noiseOnly` 校区。

**特殊形态**（第一轮各自踩过，已沉淀）：
- **字典演进漂移**（#246/#248）：reviewed 的 matched_name 会随字典换版失配 → 投产前全量校验「别名 target 存在于目标库字典」（03_students 已内建 fail-fast）。
- **主体藏 worklist**（#247 东莞）：真实学生主体可能藏在高频拼音首字母码、不在 auto 桶 → 复核须额外解码高频 worklist。
- **品牌/全名误配**（#245 印象城）：脏名先查字典找正主，有正主则改正、无对应才放弃。
- **字典覆盖缺口**（#249/#250）：噪声占位会拉低命中率（要辨识真实命中率 vs 名义）；缺口可从旧库学生校名**反建字典**救回（榆林 96→129）。
- **noiseOnly 全噪声校区**（#251 神木）：旧库校名 100% QS/ZW 噪声、零真实校名 → 命中必然 0，显式 `noiseOnly=true` 跳过两道门禁（经探查+人工核实的真实 0，非退化）。

---

## 5. 不可触犯的铁律（第一轮血泪沉淀）

1. **旧库严格只读**——阿里云深圳 RDS 镜像，禁 INSERT/UPDATE/DELETE/DDL。
2. **prod 写前必 pg_dump**——编排器首阶段自动；prod 凭证只经变量展开、不入 shell history、只回显 host。
3. **字典 = prod UI 单源**（lessons #242）——禁脚本/CSV 旁路（双真相源漂移比「不可复现」更危险）；
   灾备靠整库 pg_dump。prod→dev 字典镜像、为用户备 xlsx 供 UI 导入，均不违反。
4. **复核决策回写输入层**（lessons #238/#243）——filled/discard 是唯一可复现真相源（tracked 入 git），产物 reviewed 由脚本生成。
5. **骨架表（org/campus）不受 RLS**（lessons §4.3）——对它们做 RLS 可见性校验是空校验，必须用「唯一性 + 归属」断言；业务表才用 `assertVisibleInTx`。
6. **idmap 自然键不含可变字段**（c62820a）——campus 兜底自然键 = name + organizationId + deletedAt，绝不含 city/district（city 会被修正，纳入会致重跑误判不存在→重复插入）。
7. **Campus.city 以 config 为权威**（c62820a）——旧库 location 可能空/非标准，city 取 `cfg.city || locCity`。
8. **金额单位逐表核实**——`trade_order.*_price`=分（fenDirect）、`student_class_hour.tuition`=元（yuanToFen）。
9. **prisma 走 DIRECT_URL（superuser 绕 RLS）写入**——但 orgId/campusId 必须显式正确填充，commit 前内联校验。

---

## 6. 未来「真正迁移」前的待评估项

第一轮是切片，真正全量迁移前需复核：

- **数据新鲜度**：旧库仍在运营（first-round 时旧库 orders 到 ~6-01）。真正迁移时旧库会有更新数据，
  脚本幂等（idmap + DB 自然键 + commit 唯一性断言）支持重跑增量，但需确认增量语义（update vs skip）。
- **教务层**（班级/排课/考勤）——第一轮决策不迁；**Phase 8（2026-06）已推翻并补迁**：新增 08a-08f 六阶段，全 15 校区 prod 上线（详见 plan_p8_teaching.md / research_teaching_migration.md）。
- **家长 member_user**——第一轮未迁，投产后家长自绑。批量迁移见 `wechat-parent-notify-migration` 备忘。
- **测试单处置**——第一轮决策「原样钳制迁入」（textbookPaid=min(raw,payPrice)）；真正迁移可重评是否过滤。
- **大规模性能**——井岸 113（5240 学生）已验单校区可承载；全量批跑可循环 `for dept`，需加进度/分批日志。

---

## 7. 配套文档地图

| 文档 | 内容 |
|---|---|
| `scripts/migrate-legacy/README.md` | 目录结构 + 快速命令 + 铁律（操作入口） |
| `tasks/sop_campus_migration.md` | §1-§8 珠峰首迁手册；**§9 = 任意校区一键 SOP** |
| `tasks/plan_migration_toolkit.md` | 工具产品化架构/路线（P1-P5 design） |
| `tasks/plan_data_migration.md` | 旧库结构 + 字段映射全集 + 安全机制 §4 |
| `tasks/lessons.md #213~#252` | 逐校区/逐缺陷的施工记录 |
| **本文档** | 第一轮 capstone：成果 + 方法论 + 未来 playbook + 工具索引 |
</content>
</invoke>
