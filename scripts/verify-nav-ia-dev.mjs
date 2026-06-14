/**
 * 导航 IA（Option B 静态编辑式分组）dev 验证
 * 运行：npx tsx scripts/verify-nav-ia-dev.mjs   （需 tsx 以 import .ts 纯模块）
 *
 * Part A — 段标退化纯逻辑（零凭证、零浏览器）：
 *   动态 import src/lib/nav-config.ts，对 admin/sales/teacher/finance 合成可见性上下文，
 *   断言退化三规则：① 0 项隐组 ② 1 项隐段标 ③ ≥2 项显段标，外加 hideForRoles / franchiseAccess。
 * Part B — admin DOM 实渲染（Playwright）：
 *   登录 admin，断言 14 链接顺序、4 段标文本+顺序、段标非交互(<p>/无href/非pointer/11px/muted灰)、
 *   首页 active 深青绿底、导航项含 focus-visible ring 类。截图 /tmp/nav-ia-admin.png。
 */
import { chromium } from "playwright";
import { adminPass } from "./lib/test-creds.mjs";

const BASE = "https://ems-dev-claude.ben-le.net";
const failures = [];
const assert = (cond, msg) => {
  if (cond) console.log(`  ✅ ${msg}`);
  else { console.log(`  ❌ ${msg}`); failures.push(msg); }
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ============ Part A：段标退化纯逻辑 ============
console.log("=== Part A：段标退化纯逻辑（nav-config.ts 纯函数）===");
const { NAV_GROUPS, selectVisibleNavGroups } = await import("../src/lib/nav-config.ts");
const mkCan = (perms) => (p) => perms.has(p);
const resolve = (ctx) => selectVisibleNavGroups(NAV_GROUPS, ctx);
const labelsOf = (g) => g.filter((x) => x.label).map((x) => x.label);
const itemCount = (g) => g.reduce((n, x) => n + x.items.length, 0);

// admin：全显
const admin = resolve({ can: () => true, roles: ["super_admin"], isSuperAdmin: true, hasFranchiseScope: true });
assert(eq(labelsOf(admin), ["招生获客", "交易财务", "教务", "系统"]), `admin: 4 段标全显且顺序正确（实际 ${labelsOf(admin).join(",")}）`);
assert(itemCount(admin) === 14, `admin: 14 项（实际 ${itemCount(admin)}）`);

// sales：交易财务降级为 1 项隐标、教务空组消失
const salesPerms = new Set(["marketing:read", "students:read", "schoolin:read", "orders:read", "reports:read"]);
const sales = resolve({ can: mkCan(salesPerms), roles: ["sales"], isSuperAdmin: false, hasFranchiseScope: false });
assert(eq(labelsOf(sales), ["招生获客", "系统"]), `sales: 段标=[招生获客,系统]（实际 ${labelsOf(sales).join(",")}）`);
assert(itemCount(sales) === 7, `sales: 7 项（实际 ${itemCount(sales)}）`);
const salesTrade = sales.find((x) => x.items.some((i) => i.href === "/orders"));
assert(salesTrade && !salesTrade.label && salesTrade.items.length === 1, "sales: 交易财务仅订单1项→段标已抹掉（规则②）");
assert(!sales.some((x) => x.items.some((i) => i.href === "/classes")), "sales: 教务组0项→整组不渲染（规则①）");

// teacher：订单 hideForRoles 命中不出现、招生获客降级隐标
const teacherPerms = new Set(["students:read", "classes:read", "class-hours:read", "reports:read", "orders:read"]);
const teacher = resolve({ can: mkCan(teacherPerms), roles: ["teacher"], isSuperAdmin: false, hasFranchiseScope: false });
assert(eq(labelsOf(teacher), ["教务", "系统"]), `teacher: 段标=[教务,系统]（实际 ${labelsOf(teacher).join(",")}）`);
assert(!teacher.some((x) => x.items.some((i) => i.href === "/orders")), "teacher: 订单 hideForRoles 命中→不出现（即便有 orders:read）");
const teacherAcq = teacher.find((x) => x.items.some((i) => i.href === "/students"));
assert(teacherAcq && !teacherAcq.label && teacherAcq.items.length === 1, "teacher: 招生获客仅学生1项→段标已抹掉（规则②）");
assert(itemCount(teacher) === 7, `teacher: 7 项（实际 ${itemCount(teacher)}）`);

// finance：交易财务+系统各2项显标
const financePerms = new Set(["finance:read", "reports:read", "orders:read"]);
const finance = resolve({ can: mkCan(financePerms), roles: ["finance"], isSuperAdmin: false, hasFranchiseScope: false });
assert(eq(labelsOf(finance), ["交易财务", "系统"]), `finance: 段标=[交易财务,系统]（实际 ${labelsOf(finance).join(",")}）`);
assert(itemCount(finance) === 5, `finance: 5 项（实际 ${itemCount(finance)}）`);

// franchiseAccess 正交：sales 带加盟范围时「加盟分润」对非超管可见
const salesFr = resolve({ can: mkCan(salesPerms), roles: ["sales"], isSuperAdmin: false, hasFranchiseScope: true });
assert(salesFr.some((x) => x.items.some((i) => i.href === "/admin/franchise/settlements")), "franchiseScope: 加盟分润对非超管可见（franchiseAccess 正交）");
assert(!salesFr.some((x) => x.items.some((i) => i.href === "/admin/jobs")), "franchiseScope: 任务管理仍仅超管（superAdminOnly 不被 franchise 放开）");

// ============ Part B：admin DOM 实渲染 ============
console.log("\n=== Part B：admin DOM 实渲染（Playwright）===");
const EXPECTED_HREFS = [
  "/", "/marketing", "/students", "/schoolin", "/orders", "/finance",
  "/classes", "/remedials", "/class-hours", "/reports", "/settings",
  "/admin/franchise/organizations", "/admin/franchise/settlements", "/admin/jobs",
];
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const page = await ctx.newPage();

await page.goto(`${BASE}/login`);
await page.fill('input[name="username"]', "admin");
await page.fill('input[name="password"]', adminPass());
await page.click('button[type="submit"]');
await page.waitForURL(/\/$|\/home\//, { timeout: 20000 }).catch(() => {});
await page.waitForSelector('aside nav a[href="/students"]', { timeout: 20000 });

const dom = await page.evaluate(() => {
  const nav = document.querySelector("aside nav");
  const links = [...nav.querySelectorAll("a[href]")].map((a) => a.getAttribute("href"));
  const labelEls = [...nav.querySelectorAll("p")];
  const labels = labelEls.map((p) => p.textContent.trim());
  const first = labelEls[0];
  const lcs = first ? getComputedStyle(first) : null;
  const home = nav.querySelector('a[href="/"]');
  const homeCs = home ? getComputedStyle(home) : null;
  const student = nav.querySelector('a[href="/students"]');
  return {
    links, labels,
    labelTag: first?.tagName ?? null,
    labelHasHref: first?.hasAttribute("href") ?? false,
    labelCursor: lcs?.cursor ?? null,
    labelFontSize: lcs?.fontSize ?? null,
    labelColor: lcs?.color ?? null,
    homeBg: homeCs?.backgroundColor ?? null,
    studentClass: student?.className ?? "",
  };
});

assert(eq(dom.links, EXPECTED_HREFS), `admin DOM: 14 链接齐全且顺序正确（实际 ${dom.links.length} 项）`);
assert(eq(dom.labels, ["招生获客", "交易财务", "教务", "系统"]), `admin DOM: 4 段标文本+顺序（实际 ${dom.labels.join(",")}）`);
assert(dom.labelTag === "P", `段标是 <p>（非交互元素，实际 ${dom.labelTag}）`);
assert(dom.labelHasHref === false, "段标无 href（不可点击）");
assert(dom.labelCursor !== "pointer", `段标 cursor 非 pointer（实际 ${dom.labelCursor}）`);
assert(dom.labelFontSize === "11px", `段标字号 11px（实际 ${dom.labelFontSize}）`);
// muted-foreground hsl(215.4 16.3% 43%) ≈ rgb(92,106,128)，明显浅于 sidebar-foreground(L26%≈rgb63)
const avg = (() => {
  const m = (dom.labelColor || "").match(/(\d+),\s*(\d+),\s*(\d+)/);
  return m ? (Number(m[1]) + Number(m[2]) + Number(m[3])) / 3 : -1;
})();
assert(avg >= 90 && avg <= 140, `段标 muted 灰（avg 通道 ${avg.toFixed(0)} ∈ [90,140]，区别于深前景色）`);
assert(dom.homeBg === "rgb(27, 121, 109)", `首页 active 深青绿实色底 #1B796D（实际 ${dom.homeBg}）`);
assert(/focus-visible:ring-1/.test(dom.studentClass), "导航项含 focus-visible:ring-1（键盘可达 focus ring）");

const aside = await page.$("aside");
if (aside) await aside.screenshot({ path: "/tmp/nav-ia-admin.png" });
console.log("  截图 /tmp/nav-ia-admin.png");

await browser.close();

// ============ 总结 ============
console.log("\n=== 验证总结 ===");
if (failures.length === 0) {
  console.log("✅ 全部断言通过");
  process.exit(0);
} else {
  console.log(`❌ ${failures.length} 个断言失败:`);
  failures.forEach((f) => console.log(`  - ${f}`));
  process.exit(1);
}
