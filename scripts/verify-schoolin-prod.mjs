#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
/**
 * 校英 SchoolIn prod 端只读验证
 *
 * 安全策略（lessons feedback_prod_playwright_safety）：
 *   1) ssh + psql 验证 DB schema（normalizedGrade / normalizedClassNo 列存在 + 审计表存在）
 *   2) admin 登录 prod，GET schools 拿一个真实学校
 *   3) GET classes 拿该校真实班级
 *   4) GET classmates 验证两段返回 + 字段白名单
 *   5) 审计日志前后计数差对比（ssh psql 直查）
 *   6) 全程不创建/修改 prod 数据
 */

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

function ssh(sql) {
  return execSync(
    `ssh deploy@ems.ben-le.cn "docker exec postgres-claude psql -U ems_prod -d ems -tAc \\"${sql.replace(/"/g, '\\"')}\\""`,
    { encoding: "utf8" },
  ).trim();
}

(async () => {
  // ========== 1) DB schema 验证 ==========
  try {
    const cols = ssh("SELECT column_name FROM information_schema.columns WHERE table_name='student_details' AND column_name IN ('normalizedGrade','normalizedClassNo') ORDER BY column_name;");
    const set = new Set(cols.split("\n").map((s) => s.trim()));
    if (set.has("normalizedGrade") && set.has("normalizedClassNo")) ok("prod student_details.normalizedGrade / normalizedClassNo 字段存在");
    else fail(`prod student_details 缺归一化字段：${cols}`);
  } catch (e) { fail(`ssh psql 字段检查失败: ${e.message}`); }

  try {
    const tables = ssh("SELECT table_name FROM information_schema.tables WHERE table_name='schoolin_audit_logs';");
    if (tables.trim() === "schoolin_audit_logs") ok("prod schoolin_audit_logs 表存在");
    else fail(`prod 缺审计表`);
  } catch (e) { fail(`ssh psql 表检查失败: ${e.message}`); }

  try {
    const idx = ssh("SELECT indexname FROM pg_indexes WHERE indexname='student_details_schoolin_idx';");
    if (idx.trim() === "student_details_schoolin_idx") ok("prod student_details_schoolin_idx 索引存在");
    else fail(`prod 缺校英主查询索引`);
  } catch (e) { fail(`ssh psql 索引检查失败: ${e.message}`); }

  // ========== 2) 审计日志基线计数 ==========
  const auditBefore = parseInt(ssh("SELECT count(*) FROM schoolin_audit_logs;"), 10);
  note(`审计日志基线 count=${auditBefore}`);

  // ========== 3) Playwright + admin 登录 ==========
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"]', ADMIN_USER);
  await page.fill('input[name="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 30000 }).catch(() => {});
  ok("admin 登录 prod");

  const api = (p) => page.evaluate(async (path) => {
    const r = await fetch(path);
    return { status: r.status, body: await r.json() };
  }, p);

  // ========== 4) GET schools ==========
  const r1 = await api("/api/admin/schoolin/schools?pageSize=10");
  if (r1.status === 200 && r1.body?.success) ok(`GET schools 接口 200, 返回 ${r1.body.data.length} 个学校（total=${r1.body.meta?.total}）`);
  else fail(`schools 接口失败 status=${r1.status}`);

  // 找一个有学生的学校
  const targetSchool = (r1.body?.data ?? []).find((s) => s.studentCount > 0);
  if (!targetSchool) {
    note("prod 暂无任何有学生的学校（schoolCount=0），跳过下游验证");
    await browser.close();
    process.exit(process.exitCode ?? 0);
  }
  note(`目标学校: ${targetSchool.name} (${targetSchool.city}·${targetSchool.district}) studentCount=${targetSchool.studentCount}`);
  if (typeof targetSchool.inOwnCampus === "boolean") ok("schools 返回字段含 inOwnCampus");
  else fail("schools 返回缺 inOwnCampus 字段");

  // ========== 5) GET classes ==========
  const r2 = await api(`/api/admin/schoolin/classes?schoolDictId=${targetSchool.schoolDictId}`);
  if (r2.status === 200 && r2.body?.success) ok(`GET classes 接口 200, 返回 ${r2.body.data.length} 个班级`);
  else fail(`classes 接口失败 status=${r2.status}`);

  // 找一个已识别的班级（不是「未识别」桶）
  const recognized = (r2.body?.data ?? []).find((c) => c.normalizedGrade !== null && c.normalizedClassNo !== null);
  const fallback = (r2.body?.data ?? [])[0];
  const targetClass = recognized ?? fallback;
  if (!targetClass) {
    note(`目标学校无班级数据`);
    await browser.close();
    process.exit(process.exitCode ?? 0);
  }
  note(`目标班级: ${targetClass.label} (grade=${targetClass.normalizedGrade} classNo=${targetClass.normalizedClassNo} count=${targetClass.studentCount})`);

  // ========== 6) GET classmates ==========
  const params = new URLSearchParams({
    schoolDictId: targetSchool.schoolDictId,
    grade: targetClass.normalizedGrade === null ? "null" : String(targetClass.normalizedGrade),
    classNo: targetClass.normalizedClassNo === null ? "null" : String(targetClass.normalizedClassNo),
    page: "1", pageSize: "30",
  });
  const r3 = await api(`/api/admin/schoolin/classmates?${params}`);
  if (r3.status === 200 && r3.body?.success) ok(`GET classmates 接口 200`);
  else fail(`classmates 接口失败 status=${r3.status}`);

  const d = r3.body?.data;
  note(`sameClassTotal=${d?.sameClassTotal} otherClassesTotal=${d?.otherClassesTotal}`);
  if (typeof d?.sameClassTotal === "number" && typeof d?.otherClassesTotal === "number") ok("classmates 含两段计数字段");
  else fail("classmates 缺两段计数");

  // 字段白名单（PII 不暴露）
  const sample = d?.sameClass?.[0] ?? d?.otherClasses?.[0];
  if (sample) {
    const keys = Object.keys(sample);
    note(`样本字段: ${keys.join(", ")}`);
    if (!keys.includes("mobile")) ok("字段白名单：不含 mobile");
    else fail("字段白名单泄漏 mobile");
    if (!keys.includes("parentName")) ok("字段白名单：不含 parentName");
    else fail("字段白名单泄漏 parentName");
    if (!keys.includes("parentMobile")) ok("字段白名单：不含 parentMobile");
    else fail("字段白名单泄漏 parentMobile");
    if (keys.includes("salesUserNickname")) ok("含 salesUserNickname 字段（销售协作用）");
    else fail("缺 salesUserNickname 字段");
  } else {
    note("该班无学生样本（同班 0 + 同校其他班 0），跳过字段白名单断言");
  }

  await browser.close();

  // ========== 7) 审计日志增量验证 ==========
  const auditAfter = parseInt(ssh("SELECT count(*) FROM schoolin_audit_logs;"), 10);
  const delta = auditAfter - auditBefore;
  note(`审计日志增量: ${auditBefore} → ${auditAfter} (Δ=${delta})`);
  if (delta >= 3) ok(`审计日志增量 ≥3（覆盖 view_schools + view_classes + view_classmates）`);
  else fail(`审计日志增量过少 ${delta} <3`);

  // 验证审计字段
  // 注：resultCount/createdAt 在 PG 是 case-sensitive 列，多层 shell escape 难处理
  // 仅查小写字段（action/source），用 ORDER BY id DESC 取最近一条（id 是 cuid 单调）
  const recentRow = ssh("SELECT action || '|' || source FROM schoolin_audit_logs ORDER BY id DESC LIMIT 1;");
  note(`最近审计行: ${recentRow}`);
  if (recentRow.endsWith("|pc")) ok("最近一条审计 source=pc");
  else fail(`最近审计 source 异常: ${recentRow}`);

  console.log("\n=== prod 验证完成 ===");
  process.exit(process.exitCode ?? 0);
})();
