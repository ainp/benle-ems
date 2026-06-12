/**
 * 验证：系统设置「收款账户」Tab 下线（入口收编到校区管理行内弹窗）
 *   1. /settings TabsList 不再渲染「收款账户」tab
 *   2. 旧深链 /settings?tab=merchant-accounts 兜底回默认 tab，内容区非空
 *   3. 校区管理行「收款账户」按钮仍可打开弹窗，且弹窗内已有账户行带「删除」按钮
 *   3c. 同渠道多账户（轮换池）全量渲染：临时建第二个微信账户 → 弹窗两行都可管理 + 「新增」常驻（建后清理）
 *   4. 底层 API /api/merchant-accounts 不受影响（仍 200）
 *   5. campus_admin 仍保留「收款账户」Tab（其唯一管理入口：「校区管理」Tab 超管专属）：
 *      临时建校管用户 → 新 context 登录 → Tab 可见 + 内容可用 + 校区管理 Tab 不可见（建后清理）
 *
 * 跑法：DOTENV_CONFIG_PATH=.env.development.local npx tsx -r dotenv/config scripts/verify-merchant-tab-removal-dev.mjs
 */
import { execSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chromium } from "playwright";
import { loginAs } from "./lib/playwright-login.mjs";

const BASE = process.env.BASE ?? "http://localhost:20300";

let pass = 0, failed = 0;
const ok = (m) => { console.log(`✅ ${m}`); pass++; };
const fail = (m) => { console.log(`❌ ${m}`); failed++; };
const note = (m) => console.log(`ℹ ${m}`);

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await loginAs(page, { base: BASE });

  // ===== 1. /settings 无「收款账户」tab =====
  await page.goto(`${BASE}/settings`);
  await page.waitForSelector('[role="tablist"]', { timeout: 15000 });
  const tabNames = await page.$$eval('[role="tab"]', (els) => els.map((e) => e.textContent?.trim()));
  note(`tabs: ${tabNames.join(" / ")}`);
  tabNames.includes("收款账户")
    ? fail("1. 「收款账户」tab 仍存在")
    : ok("1. 「收款账户」tab 已移除");
  tabNames.includes("校区管理") && tabNames.includes("转岗记录")
    ? ok("1b. 其余 tab（校区管理/转岗记录）未受影响")
    : fail(`1b. 其余 tab 异常: ${tabNames.join(",")}`);

  // ===== 2. 旧深链兜底 =====
  await page.goto(`${BASE}/settings?tab=merchant-accounts`);
  await page.waitForSelector('[role="tablist"]', { timeout: 15000 });
  await page.waitForTimeout(800);
  const activeTab = await page.$eval('[role="tab"][data-state="active"]', (e) => e.textContent?.trim()).catch(() => null);
  const activePanelText = await page.$eval('[role="tabpanel"][data-state="active"]', (e) => (e.textContent ?? "").trim()).catch(() => "");
  activeTab && activeTab !== "收款账户"
    ? ok(`2. 旧深链 ?tab=merchant-accounts 兜底到「${activeTab}」`)
    : fail(`2. 旧深链兜底失败 activeTab=${activeTab}`);
  activePanelText.length > 0
    ? ok("2b. 兜底后内容区非空")
    : fail("2b. 兜底后内容区为空白");

  // ===== 3. 校区管理行内弹窗 + 删除按钮 =====
  await page.goto(`${BASE}/settings?tab=campuses`);
  await page.waitForSelector("table tbody tr", { timeout: 15000 });
  // 找「印象城旗舰校区」行（dev 已有 YINXIANGCHENG 账户）；找不到就用第一行
  let row = page.locator("tbody tr", { hasText: "印象城旗舰校区" }).first();
  if ((await row.count()) === 0) row = page.locator("tbody tr").first();
  const rowName = (await row.locator("td").first().textContent())?.trim();
  await row.getByText("收款账户", { exact: true }).click();
  await page.waitForSelector('[role="dialog"]', { timeout: 10000 });
  const dialogTitle = await page.$eval('[role="dialog"] h2', (e) => e.textContent?.trim()).catch(() => "");
  dialogTitle?.includes("收款账户")
    ? ok(`3. 校区行「收款账户」弹窗正常打开（${rowName} → ${dialogTitle}）`)
    : fail(`3. 弹窗标题异常: ${dialogTitle}`);
  await page.waitForTimeout(1200); // 等账户加载
  const delBtns = await page.locator('[role="dialog"] button', { hasText: "删除" }).count();
  const hasAccountRow = await page.locator('[role="dialog"] button', { hasText: "编辑" }).count();
  if (hasAccountRow > 0) {
    delBtns > 0
      ? ok(`3b. 弹窗内已有账户行带「删除」按钮（编辑=${hasAccountRow} 删除=${delBtns}）`)
      : fail("3b. 弹窗内有账户行但无「删除」按钮");
  } else {
    note(`3b. ${rowName} 弹窗内无已配置账户行，跳过删除按钮断言（delBtns=${delBtns}）`);
  }

  // ===== 3c. 同渠道多账户全量渲染（轮换池场景，旧 Tab 下线后弹窗必须等价覆盖） =====
  // 取当前弹窗对应校区 id + 该校区微信账户数基准
  const campusInfo = await page.evaluate(async (name) => {
    const j = await (await fetch("/api/merchant-accounts")).json();
    const hit = (j.data || []).find((a) => a.campus?.name === name);
    if (!hit) return null;
    const wechatCount = (j.data || []).filter((a) => a.campusId === hit.campusId && a.channel === "wechat").length;
    return { campusId: hit.campusId, wechatCount };
  }, rowName);
  if (!campusInfo) {
    note("3c. 该校区无现存账户，跳过多账户断言");
  } else {
    const created = await page.evaluate(async (campusId) => {
      const r = await fetch("/api/merchant-accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ campusId, channel: "wechat", name: "TEMP-验证多账户勿用", status: 1 }),
      });
      return r.json();
    }, campusInfo.campusId);
    if (!created?.success) {
      fail(`3c. 临时账户创建失败: ${JSON.stringify(created?.error ?? created)}`);
    } else {
      try {
        // 关闭再重开弹窗刷新数据
        await page.keyboard.press("Escape");
        await page.waitForTimeout(400);
        await row.getByText("收款账户", { exact: true }).click();
        await page.waitForSelector('[role="dialog"]', { timeout: 10000 });
        await page.waitForTimeout(1200);
        const editBtns = await page.locator('[role="dialog"] button', { hasText: "编辑" }).count();
        const expectRows = hasAccountRow + 1; // 原有全部账户行 + 临时微信账户 1 行
        editBtns === expectRows
          ? ok(`3c. 同渠道多账户全量渲染（账户行=${editBtns}，含临时第 ${campusInfo.wechatCount + 1} 个微信账户）`)
          : fail(`3c. 弹窗账户行=${editBtns}，期望 ${expectRows}（多账户未全量渲染）`);
        const addBtns = await page.locator('[role="dialog"] button', { hasText: "新增" }).count();
        addBtns === 2
          ? ok("3d. 「新增」按钮常驻（微信/支付宝各 1，已有账户仍可加轮换池）")
          : fail(`3d. 「新增」按钮=${addBtns}，期望 2（已有账户时新增入口丢失）`);
      } finally {
        const del = await page.evaluate(async (id) => (await fetch(`/api/merchant-accounts?id=${id}`, { method: "DELETE" })).json(), created.data.id);
        del?.success ? note("3c. 临时账户已清理") : fail(`3c. 临时账户清理失败！id=${created.data.id}，请手动删除`);
      }
    }
  }

  // ===== 4. 底层 API 不受影响 =====
  const apiRes = await page.evaluate(async () => {
    const r = await fetch("/api/merchant-accounts");
    const j = await r.json();
    return { status: r.status, success: j.success, count: Array.isArray(j.data) ? j.data.length : -1 };
  });
  apiRes.status === 200 && apiRes.success
    ? ok(`4. GET /api/merchant-accounts 仍正常（200，${apiRes.count} 条）`)
    : fail(`4. API 异常: ${JSON.stringify(apiRes)}`);

  // ===== 5. campus_admin 保留 Tab（lessons #283 等价矩阵：角色维度） =====
  // 超管会话建临时校管用户（铁律：只新增测试数据，用毕删除）
  const tempUsername = "temp-ca-verify-merchant";
  const tempPassword = `T!${randomBytes(9).toString("base64url")}`; // 运行时随机，临时号用毕即删不留持久凭据
  const setup = await page.evaluate(async ({ username, password }) => {
    const rolesJ = await (await fetch("/api/roles")).json();
    const roleList = rolesJ.data?.list ?? rolesJ.data ?? [];
    const caRole = roleList.find((r) => r.code === "campus_admin");
    if (!caRole) return { error: "找不到 campus_admin 角色" };
    const campusesJ = await (await fetch("/api/campuses?simple=1")).json();
    const campusList = campusesJ.data?.list ?? campusesJ.data ?? [];
    const campus = campusList.find((c) => c.name?.includes("印象城")) ?? campusList[0];
    if (!campus) return { error: "找不到校区" };
    const createJ = await (await fetch("/api/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        nickname: "TEMP-校管验证勿用", username, password,
        roleIds: [caRole.id], campusIds: [campus.id], status: 1,
      }),
    })).json();
    if (!createJ.success) return { error: `创建失败: ${JSON.stringify(createJ.error)}` };
    return { userId: createJ.data.id, campusName: campus.name };
  }, { username: tempUsername, password: tempPassword });

  if (setup.error) {
    fail(`5. 临时 campus_admin 创建失败: ${setup.error}`);
  } else {
    note(`5. 临时校管已建（${setup.campusName}），新 context 登录…`);
    // createUser 默认 mustChangePassword=true → 首登重定向改密页；临时号直接清标志（只动自己刚建的数据）
    const fixScript = `const {PrismaClient}=require('@prisma/client');const p=new PrismaClient({datasourceUrl:process.env.DIRECT_URL});(async()=>{await p.user.update({where:{id:'${setup.userId}'},data:{mustChangePassword:false}});await p.$disconnect();})();`;
    execSync(`docker exec app-claude node -e "eval(Buffer.from('${Buffer.from(fixScript).toString("base64")}','base64').toString())"`);
    const caCtx = await browser.newContext(); // 独立 context 避免 cookies 冲突（lessons #155）
    const caPage = await caCtx.newPage();
    try {
      await loginAs(caPage, { base: BASE, username: tempUsername, password: tempPassword });
      await caPage.goto(`${BASE}/settings`);
      await caPage.waitForSelector('[role="tablist"]', { timeout: 15000 });
      const caTabs = await caPage.$$eval('[role="tab"]', (els) => els.map((e) => e.textContent?.trim()));
      note(`5. campus_admin tabs: ${caTabs.join(" / ")}`);
      caTabs.includes("收款账户")
        ? ok("5. campus_admin 仍可见「收款账户」Tab")
        : fail(`5. campus_admin 丢失「收款账户」Tab: ${caTabs.join(",")}`);
      caTabs.includes("校区管理")
        ? fail("5b. campus_admin 不应看到「校区管理」Tab（超管专属）")
        : ok("5b. 「校区管理」Tab 对 campus_admin 不可见（Tab 是其唯一收款账户入口，成立）");
      if (caTabs.includes("收款账户")) {
        await caPage.getByRole("tab", { name: "收款账户" }).click();
        await caPage.waitForTimeout(1500);
        const panelText = await caPage.$eval('[role="tabpanel"][data-state="active"]', (e) => (e.textContent ?? "").trim()).catch(() => "");
        const hasAddBtn = await caPage.locator('[role="tabpanel"][data-state="active"] button', { hasText: "新增收款账户" }).count();
        panelText.length > 0 && hasAddBtn > 0
          ? ok("5c. Tab 内容可用（列表渲染 + 新增按钮在）")
          : fail(`5c. Tab 内容异常 textLen=${panelText.length} addBtn=${hasAddBtn}`);
      }
    } catch (e) {
      fail(`5. campus_admin 流程异常: ${e.message?.split("\n")[0]}（落点 ${caPage.url()}）`);
    } finally {
      await caCtx.close();
      const del = await page.evaluate(async (id) => (await fetch(`/api/users?id=${id}`, { method: "DELETE" })).json(), setup.userId);
      del?.success ? note("5. 临时校管已清理") : fail(`5. 临时校管清理失败！id=${setup.userId} ${JSON.stringify(del?.error)}，请手动删除`);
    }
  }

  await browser.close();
  console.log(`\n===== 结果: ${pass} 通过 / ${failed} 失败 =====`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
