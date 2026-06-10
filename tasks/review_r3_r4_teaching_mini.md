# R3+R4 审查报告 — 教务域 + 小程序 API 面（2026-06-09）

审查范围：homework / class / attendance / enrollment 路由与 service 守卫（PC + mini 双端）+
小程序 staff 端点（approvals / annotate / leads）行级过滤交叉验证。

---

## 一、核心结论：教师"拥有班级"校验未贯彻到全部作业端点（不一致疏漏）

代码里**已建立正确的教师行级校验模式** `assertTeacherOwnsAttachment(attachmentId, userId)`
（class.teachers.userId 链路）+ `isPrivilegedForRowFilter(roles)`（放行 admin/campus_admin/receptionist），
并在**批注端点双端正确应用**：
- `src/app/api/homework-attachments/[id]/annotate/route.ts`（PC）✅
- `src/app/api/wechat/mini/homework-attachments/[id]/annotate/route.ts`（mini）✅

但**批改 / 看提交端点全部漏了这道校验**，只剩 org 级隔离：

| 端点 | 文件 | 缺失校验 |
|---|---|---|
| PC 批改 | `homeworks/[id]/grade/[studentId]/route.ts` | 只 `permission:classes:write` + org，无 teacher-owns-class |
| mini 批改 | `wechat/mini/homeworks/[id]/grade/[studentId]/route.ts` | 同上（R2 已记 P2-1） |
| mini 看全班提交 | `wechat/mini/homeworks/[id]/submissions/route.ts` | 只 org，且**无 userType 守卫**（见下） |

**效果**：持 `classes:write` 的 teacher（权限点放行 teacher）可批改 / 查看**同 org 内任意班级**的
作业，与"教师行级过滤基于 ClassStudent"（lessons #138）的细粒度意图冲突。

**`submissions` 升级为 P1**：它不仅缺 owns-class，还**缺 userType 守卫**——对照同仓
`approvals/[orderId]` 注释明确写"家长视角 getMiniOrgScope 返回 orgScopeAll=true 会让 service 层
org 守卫形同虚设；必须在路由层挡住"。submissions 没挡 → 家长传任意 homeworkId 即可拿全班学生
姓名 + 作业 + 附件（根因：它本是 teacher 端点却没限定 staff）。

---

## 二、确认的越权清单（教务域全集，与 R1 合并去重）

### 🔴 P1（家长越权 / 隐私泄露，须优先修）—— 详见 R1 §二 P1-1
- `homeworks?studentId=X`（getStudentHomeworks 无 owner 过滤）
- `homeworks/[id]/student/[studentId]` GET/POST（读 / 替任意学生提交）
- `homeworks/[id]/submissions`（家长可调 + orgScopeAll 直通 → 整班泄露；根因缺 userType=staff）

**统一修复模式**（待批准）：
- 家长读取类：路由层 `assertStudentBelongsToParent(studentId, ctx.studentIds)` 否则 403。
- 老师端点（submissions/grade）：路由层 `if (ctx.userType!=="staff") forbidden` + 非特权角色
  `assertTeacherOwnsHomework(homeworkId, ctx.userId)`（复用 annotate 的 owns-class 链路）。

### 🟠 P2（教师间越权，同 org 内）
- PC + mini 的 `grade` 端点缺 teacher-owns-class（一致补 `assertTeacherOwnsHomework`）。

---

## 三、观察点

- **`classes/[id]/students` POST（入班）**：teacher 持 classes:write 可给同 org 任意班级入班，
  只 org 隔离，无 owns-class。业务上入班通常是 campus_admin 职责；若 teacher 不应跨班入班，
  应补 owns-class 或收紧权限点。待业务确认。
- **`classes/[id]` DELETE**：已正确 `getDataScope==="teacher"` → 只能删自己创建的班级（lessons #139）✅。
- **mini `approvals/[orderId]`**：userType=staff 守卫 + org ✅。
- **mini `leads/[id]`**：salesScope 行级校验 ✅。

---

## 四、小结

教务域无新增资金风险，问题集中在"教师/家长 ownership 校验未贯彻"。所有缺口都能用仓库
**已有的** helper（`assertTeacherOwnsAttachment` 同款 + `studentIds` 比对）补齐，属补漏而非
新建机制，改动可控。建议与 R1 P1 一并修复。
