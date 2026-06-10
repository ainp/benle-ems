/**
 * dev 反向越权验证：小程序家长/教师作业端点的 ownership 守卫（修复 R1-P1 / R3-P2）
 *
 * 背景：审查发现家长可传任意 studentId 越权读/改他人孩子作业，submissions 端点家长可拿整班隐私，
 * 教师可批改非自己班级作业。本脚本专测"他人被拒"（反向断言），补 verify 体系只测 happy path 的盲区。
 *
 * 设计：mini 端点用 Bearer JWT 鉴权（HS256 + AUTH_SECRET），脚本自签家长/教师 token 即可，
 * 无需 admin web 登录。测试用的 student/teacher/homework id 用 docker exec 跑 prisma 直接取。
 *
 * 覆盖断言（核心是 403 拒绝）：
 *   1) 家长 A 用 studentId=B（非自己孩子）查作业列表 → 403
 *   2) 家长 A 用 studentId=B 查作业详情 → 403
 *   3) 家长 A 用 studentId=B 提交作业 → 403
 *   4) 家长访问 submissions（老师端点）→ 403（userType=staff 守卫）
 *   5) 正向对照：家长 A 用自己孩子 studentId=A 查列表 → 非 403
 *   6) 教师（不拥有该作业班级）批改 → 非 200（owns-class 守卫拒绝）
 */

import { SignJWT } from "jose";
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";

const BASE = "https://ems-dev-claude.ben-le.net";

const envText = readFileSync(new URL("../.env.development.local", import.meta.url), "utf8");
const secretLine = envText.split("\n").find((l) => l.startsWith("AUTH_SECRET="));
if (!secretLine) { console.error("✗ 缺 AUTH_SECRET"); process.exit(1); }
const SECRET_KEY = new TextEncoder().encode(secretLine.split("=")[1].trim());

function signMiniToken(payload) {
  return new SignJWT(payload).setProtectedHeader({ alg: "HS256" })
    .setIssuedAt().setExpirationTime("7d").sign(SECRET_KEY);
}
function miniFetch(path, init) {
  return fetch(`${BASE}${path}`, init).then(async (r) => {
    let body = null; try { body = await r.json(); } catch {}
    return { status: r.status, body };
  });
}
const failures = [];
function assert(cond, msg) {
  if (cond) console.log(`  ✅ ${msg}`);
  else { console.log(`  ❌ ${msg}`); failures.push(msg); }
}

// 用容器内 prisma 取测试数据（DIRECT_URL + AUTH_SECRET 都在容器 env）
function fetchFixtures() {
  const script = `
const {PrismaClient}=require('@prisma/client');
const p=new PrismaClient({datasourceUrl:process.env.DIRECT_URL});
(async()=>{
  const students=await p.student.findMany({where:{deletedAt:null},take:2,select:{id:true,name:true}});
  const teacher=await p.user.findFirst({where:{deletedAt:null,status:1,userRoles:{some:{role:{code:'teacher'}}}},select:{id:true}});
  let hw=null;
  try{ hw=await p.homework.findFirst({orderBy:{createdAt:'desc'},select:{id:true,class:{select:{teachers:{select:{userId:true}}}}}}); }catch(e){}
  // 创建临时 active 家长（P3-4 撤销复查要求 token userId 对应真实 active MemberUser）
  const parent=await p.memberUser.create({data:{nickname:'authz-test-parent',status:1}});
  console.log('FIXTURES:'+JSON.stringify({students,teacher,hw,parentId:parent.id}));
  await p.$disconnect();
})();
`;
  const b64 = Buffer.from(script).toString("base64");
  const out = execSync(`docker exec app-claude node -e "eval(Buffer.from('${b64}','base64').toString())"`, { encoding: "utf8" });
  const line = out.split("\n").find((l) => l.startsWith("FIXTURES:"));
  if (!line) throw new Error("未拿到 FIXTURES 输出:\n" + out.slice(0, 500));
  return JSON.parse(line.slice("FIXTURES:".length));
}

function cleanupParent(parentId) {
  const s = `const {PrismaClient}=require('@prisma/client');const p=new PrismaClient({datasourceUrl:process.env.DIRECT_URL});(async()=>{await p.memberUser.delete({where:{id:'${parentId}'}}).catch(()=>{});await p.$disconnect();})();`;
  const b64 = Buffer.from(s).toString("base64");
  try { execSync(`docker exec app-claude node -e "eval(Buffer.from('${b64}','base64').toString())"`); } catch {}
}

(async () => {
  console.log("=== 取测试数据（容器内 prisma）===");
  const { students, teacher, hw, parentId } = fetchFixtures();
  const sA = students[0], sB = students[1];
  if (!sA || !sB) { console.error("  ✗ 需 ≥2 个学生"); cleanupParent(parentId); process.exit(1); }
  console.log(`  家长A孩子: ${sA.name}(${sA.id})  他人B: ${sB.name}(${sB.id})  临时家长=${parentId}`);

  // 家长 A 的 JWT：userId=真实 active MemberUser（过 P3-4 复查），studentIds 只含自己孩子
  const parentA = await signMiniToken({
    userId: parentId, userType: "parent", roles: ["parent"], campusIds: [], studentIds: [sA.id],
  });
  const h = { Authorization: `Bearer ${parentA}` };

  console.log("\n=== 家长越权读写他人孩子（应全部 403）===");
  const r1 = await miniFetch(`/api/wechat/mini/homeworks?studentId=${sB.id}`, { headers: h });
  assert(r1.status === 403, `列表越权被拒 (got ${r1.status})`);
  const r2 = await miniFetch(`/api/wechat/mini/homeworks/anyhwid/student/${sB.id}`, { headers: h });
  assert(r2.status === 403, `详情越权被拒 (got ${r2.status})`);
  const r3 = await miniFetch(`/api/wechat/mini/homeworks/anyhwid/student/${sB.id}`, {
    method: "POST", headers: { ...h, "Content-Type": "application/json" }, body: JSON.stringify({ attachments: [] }),
  });
  assert(r3.status === 403, `提交越权被拒 (got ${r3.status})`);

  console.log("\n=== 家长访问老师端点 submissions（应 403）===");
  const r4 = await miniFetch(`/api/wechat/mini/homeworks/anyhwid/submissions`, { headers: h });
  assert(r4.status === 403, `submissions 拒绝家长 (got ${r4.status})`);

  console.log("\n=== 正向对照：家长查自己孩子（应非 403）===");
  const r5 = await miniFetch(`/api/wechat/mini/homeworks?studentId=${sA.id}`, { headers: h });
  assert(r5.status !== 403, `家长查自己孩子未被误拒 (got ${r5.status})`);

  console.log("\n=== 教师 owns-class 守卫已接线 ===");
  // 守卫对非特权 teacher 先校验"拥有该作业班级"：不存在/不拥有 → 抛错 → 非 200。
  // 用真实 homework（teacher 不在其班级）优先；dev 无 homework 时退化用不存在的 hwId（守卫抛"作业不存在"，同样非 200，证明守卫在 teacher 路径上生效）。
  const teacherId = teacher?.id ?? `fake-teacher-${Date.now()}`;
  const teacherTok = await signMiniToken({ userId: teacherId, userType: "staff", roles: ["teacher"], campusIds: [] });
  const targetHw = hw?.id ?? "nonexistent-homework-id";
  const owns = hw ? (hw.class?.teachers ?? []).some((t) => t.userId === teacherId) : false;
  const r6 = await miniFetch(`/api/wechat/mini/homeworks/${targetHw}/grade/${sA.id}`, {
    method: "PUT", headers: { Authorization: `Bearer ${teacherTok}`, "Content-Type": "application/json" },
    body: JSON.stringify({ score: 80, feedback: "authz-test" }),
  });
  if (owns) {
    assert(r6.status !== 403, `拥有班级的教师不被误拒 (got ${r6.status})`);
  } else {
    assert(r6.status === 403, `非拥有班级的教师批改被守卫拦截 403 (got ${r6.status})`);
  }
  console.log(`    note: targetHw=${targetHw} owns=${owns} → ${r6.status}`);

  cleanupParent(parentId);
  console.log(`\n=== 结果：${failures.length === 0 ? "全部通过 ✅" : `${failures.length} 项失败 ❌`} ===`);
  process.exit(failures.length === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
