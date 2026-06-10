# R1 审查报告 — 安全与权限基座（2026-06-09）

审查范围：`middleware.ts` / `auth.ts` / `permissions.ts` / `data-scope.ts` / `with-auth.ts` /
`mini-auth.ts` / `org-scope.ts` / `mini-org-scope.ts` / `api-response.ts` / `env.ts` +
全部 251 个 API 路由的鉴权包装覆盖 + 小程序家长/员工端点行级过滤抽查。

---

## 一、整体评价

鉴权基座**设计扎实**，多数环节达到 staff engineer 水准：

- **三层纵深防御**：`withAuth`（RBAC 权限点）→ service 层 `withOrgScope`（org 行级）→ PG RLS（DB 兜底）。
- **fail-closed 习惯好**：`org-scope.ts` 用 `["__NO_ORG__"]` 而非空数组（防 ORM 把空 IN 降级为 TRUE）；
  `buildOrgScopeClause` 绝不输出 `Prisma.empty`；多-org 用户在 RLS 单值上下文下 fail-closed 拒绝（铁律 12）。
- **scopeRole 投影边界清晰**：`SCOPE_ROLE_PROJECTION` 只投影 HQ 层，ORG 层（franchisee_*）显式不投影，
  注释说明了"per-org 角色不能投影成全局 role"的越权风险（Codex #187 的沉淀）。
- **JWT 会话有撤销机制**：`credentialVersion` + 60s DB 复查，停用/改密后最多 60s 失效。
- **错误细节不外泄**：`serverError` 用 `instanceof Prisma.*` 吞 SQL 细节转友好文案（lessons #139）。
- **env 启动期强校验**：prod 关键密钥缺失即 crash；Edge/Client runtime 访问 secret 抛错防编译进 bundle。
- **PC 端写入入口防御**：`assertCampusOrgAccess` 在 POST 入口校验 campusId 属于可见 org（防跨 org 注入）。

---

## 二、确认的漏洞 / 风险（按优先级）

### 🔴 P1-1：小程序家长端「作业」端点完全无 studentId 越权校验（IDOR + 隐私泄露）

**根因**：`getMiniOrgScope()`（mini-org-scope.ts:34）对 `userType=parent` 直接返回
`orgScopeAll=true`，注释写明"家长视角，由 studentIds 兜底"。但下列端点**全部没有用
`ctx.studentIds` 兜底**，导致家长 orgScopeAll=true 后对全公司作业数据直通：

| 端点 | 文件 | 越权效果 |
|---|---|---|
| `GET /api/wechat/mini/homeworks?studentId=X` | `homeworks/route.ts:26` → `getStudentHomeworks(X)` | 传**任意** studentId 拿该生全部作业（homework.service.ts:548，where 只有 `{studentId}`，无 org/owner 过滤） |
| `GET /api/wechat/mini/homeworks/[id]/student/[studentId]` | `.../student/[studentId]/route.ts:11` | 传任意 studentId 拿作业详情 + 该生提交内容 |
| `POST /api/wechat/mini/homeworks/[id]/student/[studentId]` | 同上:44 | **替任意学生提交/覆盖作业**（写别人数据，submitHomework 无 owner 校验，service.ts:380） |
| `GET /api/wechat/mini/homeworks/[id]/submissions` | `.../submissions/route.ts:13` | 家长可调（**无 userType 校验**）+ orgScopeAll 直通 → 拿**全班所有学生姓名 + 作业内容 + 附件**，整班隐私泄露 |

**攻击门槛**：任意已绑定家长账号，改 query/path 里的 studentId 或 homeworkId 即可。studentId 是
cuid 不易枚举，但 `submissions` 端点只要拿到一个 homeworkId 就泄露全班，且家长可从自己孩子的
作业详情里读到 homeworkId。

**判定为漏写而非设计**：同目录对照端点全部做了行级校验——`my-students`（memberUserId=ctx.userId）、
`notifications/[id]/read`（传 owner）、`leads/[id]`（salesScope 校验）、`account-unbind`（ctx.userId）。
唯独 homework 这条线漏了。

**修复方向（待批准后实施）**：
1. 家长读取类（getStudentHomeworks / student detail）：在路由层断言 `studentId ∈ ctx.studentIds`，否则 403。
2. `submissions` 端点：加 `userType==="staff"` 守卫（这是老师视角端点，家长不该访问）。
3. 提交类（POST submit）：断言 `studentId ∈ ctx.studentIds`。
4. 更彻底：`getStudentHomeworks` 改为接收 `allowedStudentIds` 参数，service 内强制过滤（纵深）。

### 🟠 P2-1：小程序教师「批改 / 看提交」只做 org 隔离，不校验教师拥有该班级

`gradeSubmission`（homework.service.ts:433）只 `assertHomeworkOrgAccess`（org 级），
`submissions` 端点同样只 org 级。对比 PC 端 `saveAnnotation` 用的是
`assertTeacherOwnsAttachment`（class.teachers.userId 链路，更细）。

**效果**：同一 org（同校区集团）内 A 班老师可批改 / 查看 B 班作业。危害弱于 P1（仅员工间、同
org 内），但与"教师行级过滤基于 ClassStudent"（lessons #138）的细粒度意图不一致。

**修复方向**：mini 端批改/看提交复用 PC 端的"教师拥有班级"校验（`isPrivilegedForRowFilter`
放行 admin，teacher 校验 `class.teachers.some(userId=ctx.userId)`）。

### 🟡 P3-1：`/api/upload/callback` 完全无鉴权且无签名校验

`upload/callback/route.ts` 接受任意 POST body 只打日志返回 200。当前注释说"主要用于日志记录"，
未配 callbackUrl 时不暴露。但若七牛 callback 已启用，任何人可伪造回调污染日志。
**建议**：要么删除（已不用），要么按七牛回调签名（Authorization 头 + callbackBody 验签）校验。

### 🟡 P3-2：`/api/wechat/mini/binduser`（密码绑定）无失败限流

`binduser/route.ts:43` 用 username/password 验证后绑微信。无失败计数 / 锁定 / 限流，
可作离线撞库入口（compare 是 bcrypt 慢哈希，缓解但不消除）。PC 端 `auth.ts` 同样无限流，
但有 Cloudflare 兜底。**建议**：登录类端点加 IP/账号维度限流（中间件或 Redis 计数）。

---

## 三、观察点（非漏洞，记录备查）

- **`mini-auth.ts:14` JWT secret fallback**：`process.env.AUTH_SECRET || "fallback-secret-key"`。
  env.ts 已强制 AUTH_SECRET 必填（min 16），prod 不会落到 fallback；但 mini-auth 这行没走 env.ts
  的校验路径，是独立读 process.env。建议直接 `import { env }` 用 `env.AUTH_SECRET`，消除 fallback 分支
  （fallback 一旦在某 misconfig 下生效，全部 mini token 可被伪造）。
- **`mini-auth` token 7 天长有效期且无 credentialVersion 撤销**：PC 端有 60s DB 复查 + credentialVersion，
  mini token 签发后 7 天内即使员工停用 / 改密 / 解绑也持续有效（payload 自包含 roles/campusIds，
  不回查 DB）。停用员工的 mini 端访问有最长 7 天窗口。建议 mini 端也加一次轻量 DB 状态复查（参考 PC jwt callback）。
- **`debug-session` 端点**：已正确用 `NODE_ENV==="production"` 拦截，dev 下打印 secret 前缀，可接受。
- **`/api/file/[...key]`**：无鉴权但 key 是 16 位随机 hex + 签名代理，不可枚举，可接受；
  注意它对**任意** key 代理签名，若 key 泄露（如日志）则文件可被拉取——属可接受的私有 bucket 代理模式。
- **`/api/sign/[id]` 公开签约端点**：靠不可猜的 agreementId，已签合同返回脱敏，设计合理；
  但 PUT 提交签名同样只靠 id，无短信验证码等二次确认——属业务取舍，记录备查。

---

## 四、下一步建议

P1-1 是确凿的家长间越权 + 整班隐私泄露，建议**优先修复**（改动小、风险高）。
P2/P3 可纳入后续批次。等用户拍板后再动代码（CLAUDE.md 铁律：改动先提方案获同意）。

R2（资金与状态机）、R3（教务域）、R4（小程序 API 面其余端点）、R5（架构技术债）、R6（验证体系）待续。
