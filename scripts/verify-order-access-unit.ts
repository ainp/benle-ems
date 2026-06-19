/**
 * checkOrderAccess 行级越权单元验证（订单详情 + 合同 PDF 共用同一来源）。
 * 纯函数，不需容器/登录。`npx tsx scripts/verify-order-access-unit.ts`
 */
import { checkOrderAccess } from "../src/lib/order-access";
import type { AuthContext } from "../src/lib/with-auth";

let pass = 0, fail = 0;
const ok = (l: string) => { pass++; console.log("  ✅", l); };
const bad = (l: string, d = "") => { fail++; console.log("  ❌", l, d); };

const ctx = (o: Partial<AuthContext>): AuthContext => ({
  isSuperAdmin: false, roles: [], campusIds: [], userId: "u1",
  orgIds: [], orgScopeAll: false, scopeRoles: [], isHqFinance: false,
  session: {} as AuthContext["session"], ...o,
});
const ORDER = { campusId: "campusA", sellerId: "sellerX" };

if (checkOrderAccess(ORDER, ctx({ isSuperAdmin: true })) === null) ok("super_admin 放行"); else bad("super_admin 应放行");
if (checkOrderAccess(ORDER, ctx({ roles: ["teacher"] })) !== null) ok("teacher 拒绝"); else bad("teacher 应拒绝");
if (checkOrderAccess(ORDER, ctx({ roles: ["campus_admin"], campusIds: ["campusA"] })) === null) ok("campus 本校区放行"); else bad("campus 本校区应放行");
if (checkOrderAccess(ORDER, ctx({ roles: ["campus_admin"], campusIds: ["campusB"] })) !== null) ok("campus 他校区拒绝（越权挡住）"); else bad("campus 他校区应拒绝");
if (checkOrderAccess(ORDER, ctx({ roles: ["sales"], userId: "sellerX" })) === null) ok("sales 本人放行"); else bad("sales 本人应放行");
if (checkOrderAccess(ORDER, ctx({ roles: ["sales"], userId: "sellerY" })) !== null) ok("sales 他人拒绝（越权挡住）"); else bad("sales 他人应拒绝");
if (checkOrderAccess(ORDER, ctx({ roles: ["finance"], campusIds: ["campusB"] })) !== null) ok("finance 他校区拒绝"); else bad("finance 他校区应拒绝");

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail > 0 ? 1 : 0);
