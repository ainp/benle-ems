import { adminPass } from "./lib/test-creds.mjs";
// 班级详情 bug 修复后 prod 只读验证
// 验证目标：
//  1) /api/classes/[id] 不再 500（曾因 prod 缺 homeworks.deletedAt 列报错）
//  2) 班级详情页能正常渲染（不再误显示"班级不存在"）
// 只调 GET，零写操作。

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const USER = process.env.ADMIN_USER ?? "admin";
const PASS = adminPass();
// 截图中已知的两个 prod 班级 id（cmp12r3zv0009..., cmp12p9f70006...）
const KNOWN_IDS = [
  "cmp12r3zv0009o101uu35k38y",
  "cmp12p9f70006o101ypj0gv7x",
];

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  const failures = [];
  const log = (m) => console.log(m);

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', USER);
  await page.fill('input[type="password"]', PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  log(`✅ 登录 ${BASE}`);

  async function api(path) {
    return page.evaluate(async (p) => {
      const r = await fetch(p);
      const t = await r.text();
      try { return { status: r.status, body: JSON.parse(t) }; }
      catch { return { status: r.status, body: t }; }
    }, path);
  }

  for (const id of KNOWN_IDS) {
    const res = await api(`/api/classes/${id}`);
    if (res.status !== 200) {
      failures.push(`${id}: HTTP ${res.status} — ${JSON.stringify(res.body).slice(0, 200)}`);
      log(`❌ ${id}: HTTP ${res.status}`);
      continue;
    }
    if (!res.body?.success || !res.body?.data?.id) {
      failures.push(`${id}: success=false 或 data 缺 id — ${JSON.stringify(res.body).slice(0, 200)}`);
      log(`❌ ${id}: success/data 校验失败`);
      continue;
    }
    log(`✅ ${id} → ${res.body.data.no} / ${res.body.data.name}（students=${res.body.data._count?.classStudents}, schedules=${res.body.data._count?.schedules}, homeworks=${res.body.data._count?.homeworks}）`);
  }

  // UI 渲染验证：访问详情页，检查不再显示"班级不存在"
  for (const id of KNOWN_IDS) {
    await page.goto(`${BASE}/classes/${id}`);
    await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
    const notFound = await page.locator('text=班级不存在').count();
    const errorBanner = await page.locator('text=加载失败').count();
    const titleVisible = await page.locator('h1').first().isVisible().catch(() => false);
    if (notFound > 0) {
      failures.push(`UI ${id}: 仍显示"班级不存在"`);
      log(`❌ UI ${id}: 班级不存在`);
    } else if (errorBanner > 0) {
      const err = await page.locator('text=加载失败').first().innerText().catch(() => "");
      failures.push(`UI ${id}: 显示"${err}"`);
      log(`❌ UI ${id}: ${err}`);
    } else if (titleVisible) {
      const title = await page.locator('h1').first().innerText();
      log(`✅ UI ${id}: 渲染班级标题 = "${title}"`);
    } else {
      failures.push(`UI ${id}: h1 不可见，渲染未完成`);
      log(`❌ UI ${id}: h1 缺失`);
    }
  }

  await browser.close();
  if (failures.length > 0) {
    console.log("\n=== 失败 ===");
    failures.forEach((f) => console.log(" - " + f));
    process.exit(1);
  }
  console.log("\n🎉 所有验证通过");
})();
