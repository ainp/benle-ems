// Playwright 登录流程的【单一来源】——所有 verify/smoke/轮换脚本共用，避免各写一份导致漂移。
// 与 test-creds.mjs 配套：密码默认走 adminPass()（不硬编码）；登录动作（选择器/提交/等待）集中此处，
// 登录页表单一旦改版只需改这一处。lessons #260（凭据集中）+ Codex stop-gate（轮换工具与 verify 脚本集成）。
import { adminPass } from "./test-creds.mjs";

const ADMIN_USER = process.env.ADMIN_USER ?? "admin";

/**
 * 在【已创建好的 page】上以指定账号登录。调用方自管 browser/context（保留各自 viewport 等设置）。
 * @param {import('playwright').Page} page
 * @param {{ base: string, username?: string, password?: string, timeout?: number }} opts
 *   base 必填（如 http://localhost:20300 / https://ems.ben-le.cn）；username 默认 admin；
 *   password 默认 adminPass()（.env.test.local / 环境变量）。
 */
export async function loginAs(page, { base, username = ADMIN_USER, password, timeout = 15000 } = {}) {
  if (!base) throw new Error("loginAs 需要 base（登录站点根 URL）");
  const pw = password ?? adminPass();
  await page.goto(`${base}/login`);
  await page.fill('input[name="username"], input[type="text"]', username);
  await page.fill('input[type="password"]', pw);
  await page.click('button[type="submit"]');
  await page.waitForLoadState("networkidle", { timeout }).catch(() => {});
}

/**
 * 烟雾：自建无头浏览器以 admin 登录，验证会话就绪（GET /api/organizations === 200）。
 * 给轮换工具用——它没有别的浏览器上下文。未装 playwright 时返回 {ok:true, skipped:true} 不阻断。
 * @param {{ base: string, password?: string, headless?: boolean }} opts
 * @returns {Promise<{ ok: boolean, status?: number, skipped: boolean }>}
 */
export async function smokeAdminLogin({ base, password, headless = true } = {}) {
  let chromium;
  try { ({ chromium } = await import("playwright")); }
  catch { return { ok: true, skipped: true }; }
  let browser;
  try {
    browser = await chromium.launch({ headless });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, ignoreHTTPSErrors: true });
    const page = await ctx.newPage();
    await loginAs(page, { base, password });
    const status = await page.evaluate(async () => (await fetch("/api/organizations")).status);
    return { ok: status === 200, status, skipped: false };
  } finally {
    // close 超时兜底：超时即放弃等待让进程退出，chromium 随 node 退出被回收（不 reject）。
    if (browser) await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]).catch(() => {});
  }
}
