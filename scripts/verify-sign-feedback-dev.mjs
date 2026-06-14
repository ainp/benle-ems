// 合同签署「确认签署无反应」修复验证：handleSubmit 补 onInvalid（toast + 滚动到首个错误字段）
// 复现用户场景：漏选「与学员关系」点确认签署，修复前静默无反应，修复后弹 toast 并滚动定位。
// 跑法：node scripts/verify-sign-feedback-dev.mjs（ORDER_ID 默认取一个待签署整单 order）
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ORDER_ID = process.env.ORDER_ID ?? "cmpxs1gdy1l1zxr00t2i0el8f";

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
  const page = await ctx.newPage();
  let failed = 0;
  const ok = (m) => console.log(`✅ ${m}`);
  const fail = (m) => { console.log(`❌ ${m}`); failed++; };

  await page.goto(`${BASE}/sign/order/${ORDER_ID}`);
  const submitBtn = page.getByRole("button", { name: /确认签署/ });
  await submitBtn.waitFor({ timeout: 15000 }).catch(() => {});
  if (await page.getByText("合同已签署").count()) { fail("该订单已签署，请换一个待签署 order（设 ORDER_ID=）"); await browser.close(); process.exit(1); }
  if (!(await submitBtn.count())) { fail("签署表单未渲染（订单不存在/已失效？）"); await browser.close(); process.exit(1); }
  ok("待签署整单签署页渲染正常");

  // ===== 0) gender 编码转码预填：梁熙悦 DB gender=2(女) → 表单应预填「女」（Codex 抓的女学员性别丢失）=====
  // DB/全系统 1男2女 vs 签署表单 0女1男；预填若不转码，女(2)会越界卡 max(1) 或被丢弃 → 性别丢失。
  const genderText = (await page.locator("#studentGender").textContent().catch(() => "")) || "";
  if (/女/.test(genderText)) ok("DB gender=2(女) 正确转码预填为「女」（编码转换生效，女学员性别不丢失）");
  else fail(`性别未预填为「女」（实际:"${genderText.trim()}"）→ 转码未生效或该学员非 gender=2`);

  // ===== A) 空表单点确认签署 → 必须有 toast 反馈（修复前 onInvalid 缺失=静默无反应）=====
  await submitBtn.click();
  const toastA = await page.getByText(/请填写监护人姓名|请完善必填项/).first().waitFor({ timeout: 4000 }).then(() => true).catch(() => false);
  if (toastA) ok("空表单点确认 → 弹 toast 错误（修复前此处完全静默）"); else fail("空表单点确认仍无任何 toast 反馈");
  if (!(await page.getByText("签署中").count())) ok("校验失败未误触发提交（按钮未进入「签署中」）"); else fail("校验失败却进入了提交流程");

  // ===== B) 填全仅漏「与学员关系」→ toast「请选择与学员关系」+ 滚动到该字段（精确复现用户场景）=====
  await page.waitForTimeout(800);
  await page.fill("#parentName", "测试");
  await page.fill("#parentIdNo", "110108196708106450");
  await page.fill("#parentMobile", "13543898575");
  // 画电子签名（canvas）
  const canvas = page.locator("#signatureData canvas").first();
  const box = await canvas.boundingBox().catch(() => null);
  if (box) {
    await page.mouse.move(box.x + 30, box.y + 30);
    await page.mouse.down();
    await page.mouse.move(box.x + 130, box.y + 70, { steps: 8 });
    await page.mouse.move(box.x + 60, box.y + 110, { steps: 8 });
    await page.mouse.up();
    ok("电子签名已绘制");
  } else { fail("未找到签名 canvas（#signatureData canvas）"); }
  await page.waitForTimeout(400);
  await submitBtn.click();
  const toastB = await page.getByText("请选择与学员关系").first().waitFor({ timeout: 4000 }).then(() => true).catch(() => false);
  if (toastB) ok("漏选「与学员关系」→ toast「请选择与学员关系」（精确复现用户场景）"); else fail("漏选关系未弹对应 toast");
  const inView = await page.locator("#parentRelation").evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.top >= -5 && r.bottom <= window.innerHeight + 5;
  }).catch(() => false);
  if (inView) ok("自动滚动到「与学员关系」字段（已在视口内）"); else fail("未滚动到错误字段（scrollIntoView 未生效）");
  if (!(await page.getByText("合同已签署").count())) ok("漏填未提交成功（停留签署页）"); else fail("漏填竟提交成功");

  // ===== C) gender=2 预填守卫：填全(含选关系)仅漏签名 → toast「请签名」而非性别英文越界错误 =====
  // 该学员 DB gender=2 越界 max(1)；修复前预填灌入会卡校验且性别下拉空、用户无从修改 → 永远签不了。
  await page.reload();
  await submitBtn.waitFor({ timeout: 15000 }).catch(() => {});
  await page.fill("#parentName", "测试");
  await page.fill("#parentIdNo", "110108196708106450");
  await page.fill("#parentMobile", "13543898575");
  await page.locator("#parentRelation").click();
  await page.getByRole("option", { name: "父亲" }).click();
  await page.waitForTimeout(300);
  await submitBtn.click();
  const toastSign = await page.getByText("请签名").first().waitFor({ timeout: 4000 }).then(() => true).catch(() => false);
  const genderErr = await page.getByText(/less than or equal|性别取值无效/).count();
  if (toastSign) ok("填全漏签名 → toast「请签名」（校验已推进过性别，gender=2 不再卡）"); else fail("漏签名未弹「请签名」(可能仍被性别卡住)");
  if (!genderErr) ok("无性别越界错误（DB gender=2 预填守卫生效）"); else fail("仍出现性别越界错误（gender 守卫未生效）");

  console.log(failed === 0 ? "\n🎉 签署校验反馈修复 dev 验证全绿" : `\n⚠️ ${failed} 项未通过`);
  await browser.close();
  process.exit(failed === 0 ? 0 : 1);
})();
