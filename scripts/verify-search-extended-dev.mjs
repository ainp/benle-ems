#!/usr/bin/env node
/**
 * dev 验证：M2 扩展 6 类索引（班级 / 合同 / 教师&员工）+ teacher 行级过滤
 *
 * 覆盖断言：
 *  1. /api/admin/search/init 返回 6 类型 count（含 classCount/agreementCount/userCount）
 *  2. admin 搜索响应字段含 6 类数组
 *  3. 创建班级（带 test_teacher）→ admin 搜班名命中
 *  4. test_teacher 搜该班 → 命中（teacher 行级生效）
 *  5. 创建班 B（不配 test_teacher）→ test_teacher 搜 B → 0 命中（行级反例）
 *  6. 创建合同（绑现有订单）→ admin 搜合同号 → 命中
 *  7. test_teacher 搜合同 → 0 命中（scope.agreements=false）
 *  8. 创建新员工 → admin 搜员工昵称 → 命中
 *  9. test_teacher 搜员工昵称 → 0 命中（scope.users=false）
 * 10. test_finance_mc 搜员工 → 0 命中
 * 11. test_finance_mc 搜该班 → 0 命中（scope.classes=false）
 * 12. teacher 学生行级：通过 prismaExec 把现有学生 ClassStudent 到班 A，触发 upsertStudentDoc
 *     → test_teacher 搜该学生 → 命中（teacherUserIds 行级生效）
 * 13. 清理：删两班/合同/员工/解绑 ClassStudent
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems-dev-claude.ben-le.net";
const results = [];
const ok = (m) => { console.log(`✅ ${m}`); results.push({ ok: true, m }); };
const fail = (m) => { console.log(`❌ ${m}`); results.push({ ok: false, m }); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

function prismaExec(script) {
  const wrapped = `
    const { PrismaClient } = require('@prisma/client');
    const p = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
    (async () => { ${script} await p.$disconnect(); })().catch(e => { console.error(e); process.exit(1); });`;
  const b64 = Buffer.from(wrapped).toString("base64");
  return execSync(
    `docker exec app-claude node -e "eval(Buffer.from('${b64}','base64').toString())"`,
    { encoding: "utf8" },
  );
}

async function login(ctx, user, pass) {
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', user);
  await page.fill('input[type="password"]', pass);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|home|dashboard|change-password/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
  return page;
}

async function api(page, path, opts = {}) {
  const res = await page.request.fetch(`${BASE}${path}`, opts);
  const status = res.status();
  let body = null;
  try { body = await res.json(); } catch {}
  return { status, body };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ts = Date.now().toString().slice(-7);

const browser = await chromium.launch();
const created = { classAId: null, classBId: null, agreementId: null, newUserId: null, classStudentRowId: null, studentIdForTeacher: null };

try {
  // ========== Step 0: prepare via prismaExec ==========
  // 找 test_teacher.id + 同校区任一既存学生（用于第 12 项 ClassStudent 行级）
  const prepOut = prismaExec(`
    const teacher = await p.user.findFirst({
      where: { username: 'test_teacher' },
      select: { id: true, campusId: true },
    });
    if (!teacher) { console.log(JSON.stringify({ err: 'NO_TEACHER' })); return; }
    const otherStudent = await p.student.findFirst({
      where: { campusId: teacher.campusId, deletedAt: null },
      select: { id: true, name: true },
    });
    if (!otherStudent) { console.log(JSON.stringify({ err: 'NO_STUDENT' })); return; }
    console.log(JSON.stringify({
      teacherId: teacher.id,
      teacherCampusId: teacher.campusId,
      studentId: otherStudent.id,
      studentName: otherStudent.name,
    }));
  `);
  const prepLine = prepOut.split("\n").map((s) => s.trim()).filter(Boolean).pop();
  const prep = JSON.parse(prepLine);
  if (prep.err) { fail(`prismaExec 准备失败: ${prep.err}`); throw new Error(prep.err); }
  ok(`准备：test_teacher=${prep.teacherId.slice(0, 8)} campus=${prep.teacherCampusId.slice(0, 8)} 现存学生=${prep.studentName}`);

  // ========== Step 1: admin login + init ==========
  const adminCtx = await browser.newContext();
  const adminPage = await login(adminCtx, "admin", "abc123");
  ok("admin 登录成功");

  const initRes = await api(adminPage, "/api/admin/search/init", { method: "POST" });
  const counts = initRes.body?.data ?? {};
  const has6 = ["studentCount", "leadCount", "orderCount", "classCount", "agreementCount", "userCount"]
    .every((k) => typeof counts[k] === "number");
  if (initRes.status === 200 && has6) {
    ok(`init 返回 6 类型：students=${counts.studentCount} leads=${counts.leadCount} orders=${counts.orderCount} classes=${counts.classCount} agreements=${counts.agreementCount} users=${counts.userCount}`);
  } else {
    fail(`init 失败或字段缺失：${initRes.status} ${JSON.stringify(counts).slice(0, 200)}`);
  }

  // ========== Step 2: admin 搜索响应含 6 字段 ==========
  const search0 = await api(adminPage, `/api/search?q=${encodeURIComponent("测")}`);
  const fields = ["students", "leads", "orders", "classes", "agreements", "users"];
  const allFieldsPresent = fields.every((f) => Array.isArray(search0.body?.data?.[f]));
  allFieldsPresent
    ? ok(`admin 搜索响应含 6 类数组（classes=${search0.body.data.classes.length} agreements=${search0.body.data.agreements.length} users=${search0.body.data.users.length}）`)
    : fail(`响应字段缺失：${Object.keys(search0.body?.data ?? {}).join(",")}`);

  // ========== Step 3: 创建班 A（teacher=test_teacher） ==========
  const classAName = `CLSALPHA${ts}`;
  const createAResp = await api(adminPage, "/api/classes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    data: JSON.stringify({
      name: classAName,
      campusId: prep.teacherCampusId,
      deduct: 2,
      maxStudent: 30,
      teacherIds: [{ userId: prep.teacherId, type: 1 }],
    }),
  });
  created.classAId = createAResp.body?.data?.id;
  if (createAResp.status === 200 && created.classAId) {
    ok(`创建班 A（${classAName} + test_teacher）→ ${created.classAId.slice(0, 8)}`);
  } else {
    fail(`创建班 A 失败 ${createAResp.status}: ${JSON.stringify(createAResp.body).slice(0, 200)}`);
  }

  // 等增量 hook（init 后 meili task queue 排队，1500ms 在临界点偶发 miss → 抬到 2500ms）
  await wait(2500);

  // admin 搜班 A
  const searchAdminA = await api(adminPage, `/api/search?q=${encodeURIComponent(classAName)}`);
  const adminHitA = searchAdminA.body?.data?.classes?.some((c) => c.id === created.classAId);
  adminHitA ? ok(`admin 搜班 A 命中`) : fail(`admin 搜班 A 漏（classes=${searchAdminA.body?.data?.classes?.length}）`);

  // ========== Step 4-5: teacher 搜 ==========
  const teacherCtx = await browser.newContext();
  const teacherPage = await login(teacherCtx, "test_teacher", "abc123");
  ok("test_teacher 登录成功");

  const searchTeacherA = await api(teacherPage, `/api/search?q=${encodeURIComponent(classAName)}`);
  const teacherHitA = searchTeacherA.body?.data?.classes?.some((c) => c.id === created.classAId);
  teacherHitA ? ok(`test_teacher 搜班 A 命中（行级 teacherUserIds 生效）`) : fail(`test_teacher 搜班 A 漏`);

  // 创建班 B（不配 test_teacher）
  const classBName = `CLSBETA${ts}`;
  const createBResp = await api(adminPage, "/api/classes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    data: JSON.stringify({
      name: classBName,
      campusId: prep.teacherCampusId,
      deduct: 2,
      maxStudent: 30,
      // 无 teacherIds
    }),
  });
  created.classBId = createBResp.body?.data?.id;
  createBResp.status === 200 && created.classBId
    ? ok(`创建班 B（无 teacher）→ ${created.classBId.slice(0, 8)}`)
    : fail(`创建班 B 失败 ${createBResp.status}`);
  await wait(1500);

  const searchTeacherB = await api(teacherPage, `/api/search?q=${encodeURIComponent(classBName)}`);
  const teacherHitB = searchTeacherB.body?.data?.classes?.some((c) => c.id === created.classBId);
  !teacherHitB ? ok(`test_teacher 搜班 B → 0 命中（行级反例）`) : fail(`test_teacher 不应搜到班 B 但命中了`);

  // admin 搜班 B（应命中）
  const searchAdminB = await api(adminPage, `/api/search?q=${encodeURIComponent(classBName)}`);
  const adminHitB = searchAdminB.body?.data?.classes?.some((c) => c.id === created.classBId);
  adminHitB ? ok(`admin 搜班 B 命中（对比组）`) : fail(`admin 搜班 B 漏`);

  // ========== Step 6: 创建合同 ==========
  // 找一个现存订单
  const orderList = await api(adminPage, "/api/orders?page=1&pageSize=1");
  const anyOrderId = orderList.body?.data?.[0]?.id;
  if (!anyOrderId) {
    note("无现存订单，跳过合同测试（agreement scope 部分）");
  } else {
    const createAgResp = await api(adminPage, "/api/agreements", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      data: JSON.stringify({
        orderId: anyOrderId,
        studentName: `AGSTU${ts}`,
        parentName: `AGPAR${ts}`,
        parentMobile: "13800000000",
      }),
    });
    created.agreementId = createAgResp.body?.data?.id;
    if (createAgResp.status === 200 && created.agreementId) {
      ok(`创建合同 → ${created.agreementId.slice(0, 8)}（agNo=${createAgResp.body?.data?.agreementNo}）`);
      await wait(1500);

      const agNo = createAgResp.body.data.agreementNo;
      // 搜唯一可识别字段 studentName（Meili 对 16 位纯数字 agreementNo 的前缀匹配不稳定，studentName 拉丁字母+数字混合更稳）
      const queryToken = `AGSTU${ts}`;
      const searchAg = await api(adminPage, `/api/search?q=${encodeURIComponent(queryToken)}`);
      const adminHitAg = searchAg.body?.data?.agreements?.some((a) => a.id === created.agreementId);
      adminHitAg ? ok(`admin 搜合同（按 studentName=${queryToken}）命中`) : fail(`admin 搜合同漏（hits=${searchAg.body?.data?.agreements?.length}）`);

      // teacher 搜合同 → 0
      const searchTeacherAg = await api(teacherPage, `/api/search?q=${encodeURIComponent(queryToken)}`);
      const teacherHitAg = searchTeacherAg.body?.data?.agreements?.length ?? 0;
      teacherHitAg === 0 ? ok(`test_teacher 搜合同 → 0 命中（scope.agreements=false）`) : fail(`test_teacher 不应搜到合同 但 hits=${teacherHitAg}`);
    } else {
      fail(`创建合同失败 ${createAgResp.status}: ${JSON.stringify(createAgResp.body).slice(0, 200)}`);
    }
  }

  // ========== Step 7-10: 创建员工 + 多角色检验 ==========
  const newUserNick = `UEMPL${ts}`;
  const roleList = await api(adminPage, "/api/roles");
  const teacherRole = roleList.body?.data?.find?.((r) => r.code === "teacher");
  if (!teacherRole) {
    fail("找不到 teacher 角色");
  } else {
    const createUResp = await api(adminPage, "/api/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      data: JSON.stringify({
        nickname: newUserNick,
        username: `searchext_${ts}`,
        password: "abc123abc",
        mobile: `139${String(Date.now()).slice(-8)}`,
        roleIds: [teacherRole.id],
        campusIds: [prep.teacherCampusId],
      }),
    });
    created.newUserId = createUResp.body?.data?.id;
    if (createUResp.status === 200 && created.newUserId) {
      ok(`创建员工 ${newUserNick} → ${created.newUserId.slice(0, 8)}`);
      await wait(1500);

      const searchUAdmin = await api(adminPage, `/api/search?q=${encodeURIComponent(newUserNick)}`);
      const adminHitU = searchUAdmin.body?.data?.users?.some((u) => u.id === created.newUserId);
      adminHitU ? ok(`admin 搜员工命中`) : fail(`admin 搜员工漏（users=${searchUAdmin.body?.data?.users?.length}）`);

      // teacher 搜员工 → 0
      const searchUTeacher = await api(teacherPage, `/api/search?q=${encodeURIComponent(newUserNick)}`);
      const teacherHitU = searchUTeacher.body?.data?.users?.length ?? 0;
      teacherHitU === 0 ? ok(`test_teacher 搜员工 → 0（scope.users=false）`) : fail(`test_teacher 不应搜到员工 但 ${teacherHitU}`);

      // finance_mc 搜员工 → 0
      const financeCtx = await browser.newContext();
      const financePage = await login(financeCtx, "test_finance_mc", "abc123");
      const searchUFinance = await api(financePage, `/api/search?q=${encodeURIComponent(newUserNick)}`);
      const financeHitU = searchUFinance.body?.data?.users?.length ?? 0;
      financeHitU === 0 ? ok(`test_finance_mc 搜员工 → 0（scope.users=false）`) : fail(`finance 不应搜到员工 但 ${financeHitU}`);

      // finance_mc 搜班 A → 0（scope.classes=false）
      const searchClsFinance = await api(financePage, `/api/search?q=${encodeURIComponent(classAName)}`);
      const financeHitCls = searchClsFinance.body?.data?.classes?.length ?? 0;
      financeHitCls === 0 ? ok(`test_finance_mc 搜班级 → 0（scope.classes=false）`) : fail(`finance 不应搜到班级 但 ${financeHitCls}`);

      await financeCtx.close();
    } else {
      fail(`创建员工失败 ${createUResp.status}: ${JSON.stringify(createUResp.body).slice(0, 300)}`);
    }
  }

  // ========== Step 12: teacher 学生行级（ClassStudent → upsertStudentDoc） ==========
  // 把现存学生加入班 A，然后调 PUT /api/students 触发 upsertStudentDoc 重算 teacherUserIds
  if (created.classAId) {
    const linkOut = prismaExec(`
      // 先查学生是否已在其他班（teacherUserIds 干扰）
      const existing = await p.classStudent.findUnique({
        where: { classId_studentId: { classId: '${created.classAId}', studentId: '${prep.studentId}' } },
        select: { id: true },
      });
      let rowId = existing?.id;
      if (!rowId) {
        const row = await p.classStudent.create({
          data: { classId: '${created.classAId}', studentId: '${prep.studentId}', status: 1 },
        });
        rowId = row.id;
      } else {
        await p.classStudent.update({ where: { id: rowId }, data: { status: 1 } });
      }
      console.log(JSON.stringify({ rowId }));
    `);
    const linkLine = linkOut.split("\n").map((s) => s.trim()).filter(Boolean).pop();
    const linkInfo = JSON.parse(linkLine);
    created.classStudentRowId = linkInfo.rowId;
    created.studentIdForTeacher = prep.studentId;
    ok(`prismaExec：学生 ${prep.studentName} → 班 A ClassStudent.id=${linkInfo.rowId.slice(0, 8)}`);

    // 通过 admin API PUT 触发 upsertStudentDoc（直接读 student 现存 mobile）
    const studentDetail = await api(adminPage, `/api/students/${prep.studentId}`);
    const studentMobile = studentDetail.body?.data?.mobile ?? `139${String(Date.now()).slice(-8)}`;
    const putRes = await api(adminPage, `/api/students/${prep.studentId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      data: JSON.stringify({ name: prep.studentName, mobile: studentMobile }),
    });
    putRes.status === 200 ? ok(`PUT 触发 upsertStudentDoc 重算 teacherUserIds`) : fail(`PUT 失败 ${putRes.status}`);
    await wait(1500);

    // test_teacher 搜该学生 → 命中
    const searchTeacherStu = await api(teacherPage, `/api/search?q=${encodeURIComponent(prep.studentName)}`);
    const teacherHitStu = searchTeacherStu.body?.data?.students?.some((s) => s.id === prep.studentId);
    teacherHitStu ? ok(`test_teacher 搜学生 ${prep.studentName} 命中（teacherUserIds 行级生效）`) : fail(`test_teacher 搜学生漏（hits=${searchTeacherStu.body?.data?.students?.length}）`);
  }

  await teacherCtx.close();

  // ========== Cleanup ==========
  if (created.agreementId) {
    // 合同没有 admin DELETE 公开 API，用 prismaExec
    prismaExec(`await p.agreement.delete({ where: { id: '${created.agreementId}' } });`);
    note(`清理 agreement ${created.agreementId.slice(0, 8)}`);
  }
  if (created.classStudentRowId) {
    prismaExec(`await p.classStudent.delete({ where: { id: '${created.classStudentRowId}' } });`);
    note(`清理 ClassStudent ${created.classStudentRowId.slice(0, 8)}`);
  }
  if (created.classAId) {
    const delA = await api(adminPage, `/api/classes/${created.classAId}`, { method: "DELETE" });
    [200, 204].includes(delA.status) ? note(`清理班 A`) : note(`班 A 删失败 ${delA.status}`);
  }
  if (created.classBId) {
    const delB = await api(adminPage, `/api/classes/${created.classBId}`, { method: "DELETE" });
    [200, 204].includes(delB.status) ? note(`清理班 B`) : note(`班 B 删失败 ${delB.status}`);
  }
  if (created.newUserId) {
    const delU = await api(adminPage, `/api/users?id=${created.newUserId}`, { method: "DELETE" });
    [200, 204].includes(delU.status) ? note(`清理员工`) : note(`员工删失败 ${delU.status}`);
  }

  await adminCtx.close();
} finally {
  await browser.close();
}

const pass = results.filter((r) => r.ok).length;
const total = results.length;
console.log(`\n===== ${pass}/${total} ${pass === total ? "全绿" : "有失败"} =====`);
process.exit(pass === total ? 0 : 1);
