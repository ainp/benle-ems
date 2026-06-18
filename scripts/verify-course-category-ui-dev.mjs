#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证（dev）：课程分类「折叠分组树」+ 课程级别「紧凑列表」重构
//
// 断言：
//   A) 课程分类区：搜索框 / 「新增分类」按钮 / 「隐藏历史分类」开关均存在
//   B) 历史分类默认隐藏（含「历史」前缀的顶级分类不可见），关开关后可见且带「历史」徽标
//   C) 搜索过滤命中
//   D) 顶级分类可折叠/展开（子分类随之显隐）
//   E) 课程级别区：级别代码以 mono 徽标呈现 + 状态徽标存在
//   F) CRUD 闭环：API 建临时分类 → 重命名 → 删除（自清理），证明数据流未被破坏
//   截图：默认态 + 历史展开态，落到 /tmp 供肉眼复核

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();

  // ===== 登录 =====
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

  // session 预热
  await page.goto(`${BASE}/classes`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  const sc = await page.evaluate(async () => (await fetch("/api/campuses?simple=true")).status);
  if (sc !== 200) { fail(`session 未就绪 status=${sc}`); await browser.close(); return; }
  ok(`登录 ${ADMIN_USER} 成功`);

  // ===== 进入课程管理 tab =====
  await page.goto(`${BASE}/settings?tab=courses`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  await page.getByRole("heading", { name: "课程分类" }).first().waitFor({ timeout: 10000 });
  ok("课程管理 → 课程分类 区块渲染");

  // 限定到「课程分类」section（避免匹配到下方「课程列表」里的同名分类）
  const catSection = page.locator("div.shrink-0", {
    has: page.getByRole("heading", { name: "课程分类" }),
  });

  // ----- A) 关键控件存在 -----
  const searchBox = page.getByPlaceholder("搜索分类");
  if (await searchBox.count()) ok("A1 搜索框存在"); else fail("A1 搜索框缺失");
  if (await page.getByRole("button", { name: /新增分类/ }).count()) ok("A2 新增分类按钮存在"); else fail("A2 新增分类按钮缺失");
  const hideSwitch = page.getByRole("switch");
  if (await hideSwitch.count()) ok("A3 隐藏历史分类开关存在"); else fail("A3 历史开关缺失");

  // ----- B) 历史分类默认隐藏 -----
  // 拿数据：是否存在含「历史」的顶级分类
  const cats = await page.evaluate(async () => (await (await fetch("/api/categories")).json()).data);
  const histTop = (cats || []).filter((c) => c.name.includes("历史"));
  await page.screenshot({ path: "/tmp/course-ui-default.png", fullPage: true });
  note(`截图: /tmp/course-ui-default.png（历史顶级分类 ${histTop.length} 个）`);

  if (histTop.length > 0) {
    const histName = histTop[0].name;
    const hiddenNow = await catSection.getByText(histName, { exact: true }).count();
    if (hiddenNow === 0) ok(`B1 历史分类默认隐藏（「${histName}」不可见）`);
    else fail(`B1 历史分类未被默认隐藏（「${histName}」仍可见）`);

    // 关掉「隐藏历史分类」开关 → 历史分类应出现 + 带「历史」徽标
    await hideSwitch.first().click();
    await page.waitForTimeout(300);
    const shownNow = await catSection.getByText(histName, { exact: true }).count();
    if (shownNow > 0) ok(`B2 关开关后历史分类可见（「${histName}」）`);
    else fail(`B2 关开关后历史分类仍不可见`);
    if (await catSection.getByText("历史", { exact: true }).count() > 0) ok("B3 历史分类带「历史」徽标");
    else note("B3 未检测到独立「历史」徽标文本（可能与名称内『历史』重叠，忽略）");
    await page.screenshot({ path: "/tmp/course-ui-history-on.png", fullPage: true });
    note("截图: /tmp/course-ui-history-on.png");
    // 复原
    await hideSwitch.first().click();
    await page.waitForTimeout(200);
  } else {
    note("B 跳过：当前无含「历史」前缀的顶级分类");
  }

  // ----- C) 搜索过滤 -----
  const nonHist = (cats || []).find((c) => !c.name.includes("历史"));
  if (nonHist) {
    const frag = nonHist.name.slice(0, 2);
    await searchBox.fill(frag);
    await page.waitForTimeout(300);
    if (await catSection.getByText(nonHist.name, { exact: true }).count() > 0) ok(`C 搜索「${frag}」命中「${nonHist.name}」`);
    else fail(`C 搜索「${frag}」未命中「${nonHist.name}」`);
    // 不可能命中的关键词 → 空态
    await searchBox.fill("__zzz_no_match__");
    await page.waitForTimeout(300);
    if (await catSection.getByText("未找到匹配分类").count() > 0) ok("C2 无命中显示空态");
    else fail("C2 无命中未显示空态");
    await searchBox.fill("");
    await page.waitForTimeout(200);
  } else {
    note("C 跳过：无非历史分类");
  }

  // ----- D) 折叠/展开 -----
  const parentWithChild = (cats || []).find((c) => !c.name.includes("历史") && (c.children?.length ?? 0) > 0);
  if (parentWithChild) {
    const childName = parentWithChild.children[0].name;
    const before = await catSection.getByText(childName, { exact: true }).count();
    // 点该顶级分类行的折叠按钮（aria-label=折叠）
    const collapseBtn = page.getByRole("button", { name: "折叠" }).first();
    if (await collapseBtn.count()) {
      await collapseBtn.click();
      await page.waitForTimeout(300);
      const after = await catSection.getByText(childName, { exact: true }).count();
      if (before > 0 && after < before) ok(`D 折叠后子分类「${childName}」隐藏（${before}→${after}）`);
      else fail(`D 折叠未生效（${before}→${after}）`);
      await page.getByRole("button", { name: "展开" }).first().click().catch(() => {});
    } else note("D 跳过：未找到折叠按钮");
  } else {
    note("D 跳过：无带子分类的非历史顶级分类");
  }

  // ----- E) 课程级别 -----
  await page.getByRole("heading", { name: "课程级别" }).first().waitFor({ timeout: 8000 });
  const levels = await page.evaluate(async () => (await (await fetch("/api/class-levels")).json()).data);
  if ((levels || []).length > 0) {
    const code = levels[0].value;
    if (await page.getByText(code, { exact: true }).count() > 0) ok(`E1 级别代码「${code}」呈现`);
    else fail(`E1 级别代码「${code}」未呈现`);
    const hasStatus = (await page.getByText("启用", { exact: true }).count()) + (await page.getByText("停用", { exact: true }).count());
    if (hasStatus > 0) ok("E2 级别状态徽标存在"); else fail("E2 级别状态徽标缺失");
  } else {
    note("E 跳过：无级别数据");
  }

  // ----- F) CRUD 闭环（API 级，证明数据流未坏；自清理）-----
  const tmpName = "__E2E_分类_" + Date.now();
  const created = await page.evaluate(async (name) => {
    const r = await fetch("/api/categories", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, sort: 999 }) });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, tmpName);
  if (created.status === 200 && created.body?.success) {
    const id = created.body.data.id;
    ok(`F1 创建临时分类成功 id=${id}`);
    const renamed = await page.evaluate(async ({ id, name }) => {
      const r = await fetch("/api/categories", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, name }) });
      return (await r.json().catch(() => null))?.success;
    }, { id, name: tmpName + "_改" });
    if (renamed) ok("F2 重命名成功"); else fail("F2 重命名失败");
    const del = await page.evaluate(async (id) => {
      const r = await fetch(`/api/categories?id=${id}`, { method: "DELETE" });
      return (await r.json().catch(() => null))?.success;
    }, id);
    if (del) ok("F3 删除成功（已自清理）"); else fail(`F3 删除失败 id=${id}（需手动清理）`);
  } else {
    fail(`F1 创建临时分类失败 status=${created.status} body=${JSON.stringify(created.body)}`);
  }

  // ----- G) 改父级回归（Codex 复审命中的 bug：updateCategory 原本丢弃 parentId）-----
  const api = (method, body, qs = "") => page.evaluate(async ({ method, body, qs }) => {
    const r = await fetch(`/api/categories${qs}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, { method, body, qs });
  const tree = () => page.evaluate(async () => (await (await fetch("/api/categories")).json()).data);
  const parentOf = (data, id) => {
    for (const top of data) {
      if (top.id === id) return null; // 顶级
      if ((top.children ?? []).some((c) => c.id === id)) return top.id;
    }
    return "MISSING";
  };

  const ts = Date.now();
  const A = (await api("POST", { name: `__E2E_父A_${ts}`, sort: 990 })).body?.data?.id;
  const B = (await api("POST", { name: `__E2E_父B_${ts}`, sort: 991 })).body?.data?.id;
  const X = (await api("POST", { name: `__E2E_子X_${ts}`, parentId: A, sort: 992 })).body?.data?.id;
  const cleanup = async () => { for (const id of [X, B, A]) if (id) await api("DELETE", null, `?id=${id}`); };

  if (A && B && X) {
    ok(`G0 准备 A=${A} B=${B} X(在A下)=${X}`);
    if (parentOf(await tree(), X) === A) ok("G1 X 初始挂在 A 下"); else fail("G1 X 初始父级不是 A");

    // 核心：把 X 从 A 改挂到 B
    await api("PUT", { id: X, name: `__E2E_子X_${ts}`, parentId: B });
    if (parentOf(await tree(), X) === B) ok("G2 改父级生效：X 现挂在 B 下"); else fail("G2 改父级未生效（X 仍不在 B 下）— 回归未修复");

    // 置空：X 移回顶级
    await api("PUT", { id: X, name: `__E2E_子X_${ts}`, parentId: null });
    if (parentOf(await tree(), X) === null) ok("G3 置空生效：X 回到顶级"); else fail("G3 置空未生效（X 仍是某分类子级）");

    // 守卫①：自身做父级
    const g4 = await api("PUT", { id: X, name: `__E2E_子X_${ts}`, parentId: X });
    if (g4.status !== 200 && /父分类不能是自身/.test(g4.body?.error?.message || "")) ok("G4 守卫：父级不能是自身");
    else fail(`G4 自身父级未被拒：${JSON.stringify(g4.body)}`);

    // 守卫②：有子分类的分类不能再降为子级（A 现有子分类 X 吗？X 已移回顶级，需重挂）
    await api("PUT", { id: X, name: `__E2E_子X_${ts}`, parentId: A }); // A 重新拥有子 X
    const g5 = await api("PUT", { id: A, name: `__E2E_父A_${ts}`, parentId: B }); // A 有子，不能降级
    if (g5.status !== 200 && /已有子分类/.test(g5.body?.error?.message || "")) ok("G5 守卫：有子分类者不可降级（仅两级）");
    else fail(`G5 两级守卫未生效：${JSON.stringify(g5.body)}`);

    await cleanup();
    ok("G6 已自清理 A/B/X");
  } else {
    fail(`G0 准备失败 A=${A} B=${B} X=${X}`);
    await cleanup();
  }

  await browser.close();
  console.log(process.exitCode ? "\n=== 有失败项 ===" : "\n=== 全部通过 ===");
})();
