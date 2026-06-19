/**
 * 签名 re-host admin API 验证（dev）——定向收编目标订单两份合同的家长签名图到七牛。
 *   dryRun 探测 → execute 收编 → signatureUrl 变 /api/file → 重生成 PDF 签名仍在（体积不缩水）。
 * 凭证走 test-creds helper。
 */
import { adminPass } from "./lib/test-creds.mjs";
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ORDER_NO = "o202606061033111";
const AG_AUTUMN = "cmqjhia8t09rhxrieess3gab2";

let pass = 0, fail = 0;
const ok = (l) => { pass++; console.log("  ✅", l); };
const bad = (l, d = "") => { fail++; console.log("  ❌", l, d); };

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', adminPass());
  await page.click('button[type="submit"]');
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
  console.log("admin 已登录\n");

  const post = async (b) => {
    const r = await page.request.post(`${BASE}/api/admin/rehost-agreement-signatures`, { data: b });
    return { status: r.status(), json: await r.json().catch(() => ({})) };
  };

  // 1. dry-run 探测
  const dry = await post({ dryRun: true, orderNo: ORDER_NO });
  console.log("dry-run:", JSON.stringify(dry.json?.data ?? dry.json));
  if (dry.status === 200 && (dry.json?.data?.scanned ?? 0) >= 1) ok(`dry-run 探测到 ${dry.json.data.scanned} 个外链签名`);
  else bad("dry-run 未探测到候选", JSON.stringify(dry.json));

  // 2. execute 收编
  const exec = await post({ dryRun: false, orderNo: ORDER_NO });
  console.log("execute:", JSON.stringify(exec.json?.data ?? exec.json));
  if (exec.status === 200 && (exec.json?.data?.migrated ?? 0) >= 1) ok(`收编 ${exec.json.data.migrated} 个签名到七牛`);
  else bad("收编失败", JSON.stringify(exec.json));
  if ((exec.json?.data?.remaining ?? 1) === 0) ok("目标订单外链签名清零（remaining=0）");
  else bad("仍有外链残留", `remaining=${exec.json?.data?.remaining}`);

  // 3. 幂等：再跑一次应 0 命中
  const again = await post({ dryRun: false, orderNo: ORDER_NO });
  if ((again.json?.data?.scanned ?? 1) === 0) ok("幂等：重跑 0 命中"); else bad("幂等失败", JSON.stringify(again.json));

  // 4. PDF 仍带签名（七牛私有图经 signAttachmentUrl 签发 → 嵌入；体积不应缩水）
  const res = await page.request.get(`${BASE}/api/agreements/${AG_AUTUMN}/pdf`);
  const buf = await res.body();
  const isPdf = buf.slice(0, 5).toString("latin1") === "%PDF-";
  if (res.ok() && isPdf) ok("re-host 后 PDF 仍正常生成"); else bad("PDF 异常");
  if (buf.length > 80_000) ok(`re-host 后 PDF 体积 ${(buf.length / 1024).toFixed(0)}KB（签名/盖章仍嵌入）`);
  else bad(`PDF 体积缩水 ${(buf.length / 1024).toFixed(0)}KB（签名可能丢失）`);
} finally {
  await browser.close();
}
console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail > 0 ? 1 : 0);
