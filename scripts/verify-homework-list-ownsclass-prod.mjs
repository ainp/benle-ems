/**
 * prod smoke：作业列表 teacher-owns-class 守卫（观察点修复①）
 *
 * 只读、不写 prod 数据。在 VPS app 容器内一站式完成（fixture + 自签 mini token + fetch
 * localhost:3000），AUTH_SECRET 与 token 都不出容器，仅回传 3 个 HTTP 状态码做断言。
 *
 * 容器约束：rootfs/app 只读 → 脚本落地 /tmp（可写）+ NODE_PATH=/app/node_modules 让 require
 * 解析到 standalone 的 node_modules。JWT 用内置 crypto 手搓 HS256（避开 jose ESM resolver
 * 不认 NODE_PATH），与 mini-auth jose.jwtVerify(HS256, AUTH_SECRET) 兼容。
 *
 * 断言（与 dev 同口径，省家长写入项避免污染 prod）：
 *   r1) 教师查"非自己班" classId → 403（owns-class 拦截）
 *   r2) 教师查"自己班" classId → 非 403（本班教师放行）
 *   r3) 特权 campus_admin 查任意 classId → 非 403（isPrivilegedForRowFilter 放行）
 *
 * 跑法：node scripts/verify-homework-list-ownsclass-prod.mjs
 */

import { execSync } from "node:child_process";

const VPS = process.env.VPS_HOST || "ems.ben-le.cn";
const VPS_USER = process.env.VPS_USER || "deploy";
const VPS_PORT = process.env.VPS_PORT || "22";

const inContainer = `
const {PrismaClient}=require('@prisma/client');
const crypto=require('crypto');
const b64u=(b)=>Buffer.from(b).toString('base64').replace(/=/g,'').replace(/\\+/g,'-').replace(/\\//g,'_');
function signJWT(payload,secret){
  const now=Math.floor(Date.now()/1000);
  const h=b64u(JSON.stringify({alg:'HS256',typ:'JWT'}));
  const p=b64u(JSON.stringify({...payload,iat:now,exp:now+3600}));
  const sig=b64u(crypto.createHmac('sha256',secret).update(h+'.'+p).digest());
  return h+'.'+p+'.'+sig;
}
(async()=>{
  const p=new PrismaClient({datasourceUrl:process.env.DIRECT_URL});
  const cwt=await p.class.findFirst({where:{teachers:{some:{}}},select:{id:true,teachers:{select:{userId:true}}}});
  if(!cwt){console.log('PRODCHK:'+JSON.stringify({err:'no class with teacher'}));await p.$disconnect();return;}
  const teacherId=cwt.teachers[0].userId;
  const other=await p.class.findFirst({where:{id:{not:cwt.id},teachers:{none:{userId:teacherId}}},select:{id:true}});
  if(!other){console.log('PRODCHK:'+JSON.stringify({err:'no second class'}));await p.$disconnect();return;}
  const admin=await p.user.findFirst({where:{status:1,deletedAt:null,userRoles:{some:{role:{code:'campus_admin'}}}},select:{id:true}});
  const secret=process.env.AUTH_SECRET;
  const tTok=signJWT({userId:teacherId,userType:'staff',roles:['teacher'],campusIds:[]},secret);
  const aTok=admin?signJWT({userId:admin.id,userType:'staff',roles:['campus_admin'],campusIds:[]},secret):null;
  const B='http://localhost:3000';
  const f=(path,tok)=>fetch(B+path,{headers:{Authorization:'Bearer '+tok}}).then(r=>r.status).catch(()=>-1);
  const r1=await f('/api/wechat/mini/homeworks?classId='+other.id,tTok);
  const r2=await f('/api/wechat/mini/homeworks?classId='+cwt.id,tTok);
  const r3=aTok?await f('/api/wechat/mini/homeworks?classId='+other.id,aTok):null;
  console.log('PRODCHK:'+JSON.stringify({cwtId:cwt.id,otherId:other.id,teacherId,hasAdmin:!!admin,r1,r2,r3}));
  await p.$disconnect();
})();
`;

// 脚本明文经 stdin → cat 落地容器 /tmp（可写）→ node 执行 → 删除。不进命令行，规避引号嵌套。
const remote = `docker exec -i app-claude sh -c 'cat > /tmp/ownscheck.cjs && NODE_PATH=/app/node_modules node /tmp/ownscheck.cjs; rm -f /tmp/ownscheck.cjs'`;
const cmd = `ssh -p ${VPS_PORT} ${VPS_USER}@${VPS} "${remote}"`;

console.log("=== prod 容器内执行（fixture + 自签 + fetch localhost）===");
const out = execSync(cmd, { encoding: "utf8", input: inContainer });
const line = out.split("\n").find((l) => l.startsWith("PRODCHK:"));
if (!line) { console.error("未拿到 PRODCHK 输出:\n" + out.slice(0, 800)); process.exit(1); }
const res = JSON.parse(line.slice("PRODCHK:".length));
if (res.err) { console.error("✗ fixture 不足：" + res.err); process.exit(1); }
console.log(`  本班=${res.cwtId} teacher=${res.teacherId} 非本班=${res.otherId} hasAdmin=${res.hasAdmin}`);

const failures = [];
const assert = (cond, msg) => { console.log(`  ${cond ? "✅" : "❌"} ${msg}`); if (!cond) failures.push(msg); };
assert(res.r1 === 403, `教师查非本班作业列表被拒 (got ${res.r1})`);
assert(res.r2 !== 403, `本班教师查作业列表放行 (got ${res.r2})`);
if (res.hasAdmin) assert(res.r3 !== 403, `特权 campus_admin 查任意班放行 (got ${res.r3})`);
else console.log("  ⚠️ prod 无 campus_admin，跳过特权对照");

console.log(`\n=== 结果：${failures.length === 0 ? "全部通过 ✅" : `${failures.length} 项失败 ❌`} ===`);
process.exit(failures.length === 0 ? 0 : 1);
