/**
 * dev 反向越权验证：作业列表查询的 teacher-owns-class 守卫（观察点修复①）
 *
 * 背景：mini `/api/wechat/mini/homeworks?classId=` 与 PC `/api/homeworks?classId=` 的教师分支
 * 原本只做 org 过滤、缺 owns-class 校验 → 同 org 内任意非特权员工可传任意 classId 读他班作业列表。
 * 新增 assertTeacherOwnsClass + 路由层 isPrivilegedForRowFilter 分支收紧。
 *
 * 本脚本端到端验 mini 端（Bearer JWT 自签，无需 web 登录）。PC 端共用同一 service helper +
 * 同一 isPrivilegedForRowFilter 分支，tsc 0 错 + 代码对称为证。
 *
 * 覆盖断言：
 *   1) 教师 T 查"非自己班" classId → 403（owns-class 拦截，核心反向证据）
 *   2) 教师 T 查"自己班" classId → 非 403（本班教师放行）
 *   3) 特权角色 campus_admin 查任意 classId → 非 403（isPrivilegedForRowFilter 放行）
 *   4) 家长查 classId 列表 → 403（新增 userType=staff 守卫）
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

function fetchFixtures() {
  const script = `
const {PrismaClient}=require('@prisma/client');
const p=new PrismaClient({datasourceUrl:process.env.DIRECT_URL});
(async()=>{
  // 有教师的班级（取其首个 teacher 作为"本班教师"）
  const cwt=await p.class.findFirst({where:{teachers:{some:{}}},select:{id:true,name:true,teachers:{select:{userId:true}}}});
  let other=null, teacherId=null;
  if(cwt){
    teacherId=cwt.teachers[0].userId;
    // 另一个班：该 teacher 不在其教师集合（保证"非自己班"）
    other=await p.class.findFirst({where:{id:{not:cwt.id},teachers:{none:{userId:teacherId}}},select:{id:true,name:true}});
  }
  // 一个真实 active campus_admin（特权放行对照）
  const admin=await p.user.findFirst({where:{deletedAt:null,status:1,userRoles:{some:{role:{code:'campus_admin'}}}},select:{id:true}});
  // 临时 active 家长（过 P3-4 撤销复查）
  const parent=await p.memberUser.create({data:{nickname:'ownsclass-test-parent',status:1}});
  console.log('FIXTURES:'+JSON.stringify({cwt,other,teacherId,adminId:admin?.id??null,parentId:parent.id}));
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
  const { cwt, other, teacherId, adminId, parentId } = fetchFixtures();
  if (!cwt || !teacherId) { console.error("  ✗ dev 缺有教师的班级 fixture"); cleanupParent(parentId); process.exit(1); }
  if (!other) { console.error("  ✗ dev 缺第二个班级（非该教师）"); cleanupParent(parentId); process.exit(1); }
  console.log(`  本班=${cwt.name}(${cwt.id}) teacher=${teacherId}  非本班=${other.name}(${other.id})  admin=${adminId}  parent=${parentId}`);

  const teacherTok = await signMiniToken({ userId: teacherId, userType: "staff", roles: ["teacher"], campusIds: [] });
  const tH = { Authorization: `Bearer ${teacherTok}` };

  console.log("\n=== ① 教师查非自己班 classId（应 403）===");
  const r1 = await miniFetch(`/api/wechat/mini/homeworks?classId=${other.id}`, { headers: tH });
  assert(r1.status === 403, `非本班教师查作业列表被拒 (got ${r1.status})`);

  console.log("\n=== ② 教师查自己班 classId（应非 403）===");
  const r2 = await miniFetch(`/api/wechat/mini/homeworks?classId=${cwt.id}`, { headers: tH });
  assert(r2.status !== 403, `本班教师查作业列表放行 (got ${r2.status})`);

  console.log("\n=== ③ 特权 campus_admin 查任意 classId（应非 403）===");
  if (adminId) {
    const adminTok = await signMiniToken({ userId: adminId, userType: "staff", roles: ["campus_admin"], campusIds: [] });
    const r3 = await miniFetch(`/api/wechat/mini/homeworks?classId=${other.id}`, { headers: { Authorization: `Bearer ${adminTok}` } });
    assert(r3.status !== 403, `特权角色查任意班作业列表放行 (got ${r3.status})`);
  } else {
    console.log("  ⚠️ dev 无 campus_admin，跳过特权对照（不计失败）");
  }

  console.log("\n=== ④ 家长查 classId 列表（应 403，staff 守卫）===");
  const parentTok = await signMiniToken({ userId: parentId, userType: "parent", roles: ["parent"], campusIds: [], studentIds: [] });
  const r4 = await miniFetch(`/api/wechat/mini/homeworks?classId=${cwt.id}`, { headers: { Authorization: `Bearer ${parentTok}` } });
  assert(r4.status === 403, `家长查班级作业列表被拒 (got ${r4.status})`);

  cleanupParent(parentId);
  console.log(`\n=== 结果：${failures.length === 0 ? "全部通过 ✅" : `${failures.length} 项失败 ❌`} ===`);
  process.exit(failures.length === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
