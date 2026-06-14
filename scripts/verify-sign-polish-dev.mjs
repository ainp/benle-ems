// 公共签约页 taste-skill 打磨验证（视觉 + 结构去重无破坏红线）
// 跑法：node scripts/verify-sign-polish-dev.mjs（ORDER_ID 默认取待签署整单；与 verify-sign-feedback 同款）
// 配套红线回归：node scripts/verify-sign-feedback-dev.mjs（onInvalid/gender 转码，必须仍全绿）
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

  // ============ 待签署整单页 ============
  await page.goto(`${BASE}/sign/order/${ORDER_ID}`);
  const submitBtn = page.getByRole("button", { name: /确认签署/ });
  await submitBtn.waitFor({ timeout: 20000 }).catch(() => {});
  if (await page.getByText("合同已签署").count()) { fail("该订单已签署，请换 ORDER_ID="); await browser.close(); process.exit(1); }
  if (!(await submitBtn.count())) { fail("签署页未渲染（订单不存在/build 未完成？）"); await browser.close(); process.exit(1); }
  ok("签署页渲染正常");

  // 1) 品牌头：h1「培训服务合同签署」+ 青绿图标圆底
  const h1 = page.getByRole("heading", { name: "培训服务合同签署" });
  if (await h1.count()) ok("品牌头标题存在"); else fail("缺品牌头标题");
  const h1Class = (await h1.first().getAttribute("class").catch(() => "")) || "";
  if (/text-xl/.test(h1Class)) ok("标题升级到 text-xl（分量提升）"); else fail(`标题非 text-xl（实际 class:"${h1Class}"）`);
  if (await page.locator("header .bg-primary\\/10").count()) ok("品牌图标青绿圆底 bg-primary/10"); else fail("缺品牌图标圆底");

  // 2) 数字走 .tabular（金额/课时/合计等宽斜杠零）
  const tabularCount = await page.locator(".tabular").count();
  if (tabularCount >= 3) ok(`数字 .tabular 已应用（${tabularCount} 处）`); else fail(`.tabular 处数过少（${tabularCount}）`);

  // 3) staggered 进场动效 class（信息卡 + 3 表单卡 + 提交区）
  const fadeCount = await page.locator(".animate-fade-up").count();
  if (fadeCount >= 4) ok(`staggered 进场动效就位（${fadeCount} 个 animate-fade-up）`); else fail(`animate-fade-up 过少（${fadeCount}）`);

  // 4) 提交按钮 active 微交互
  const btnClass = (await submitBtn.getAttribute("class").catch(() => "")) || "";
  if (/active:scale-\[0\.98\]/.test(btnClass)) ok("提交按钮 active:scale 微交互"); else fail(`提交按钮缺 active:scale（class:"${btnClass}"）`);

  // 5) 无裸 Tailwind 颜色（全部走品牌语义 token）
  const html = await page.content();
  const leaks = ["text-gray-500", "text-gray-400", "text-gray-300", "bg-gray-50", "border-gray-300", "text-green-500", "text-red-500"].filter((c) => html.includes(c));
  if (leaks.length === 0) ok("无裸 gray/green/red class（全走语义 token）"); else fail(`仍含裸色 class：${leaks.join(", ")}`);

  // 6) 课程块/背景走 bg-muted token
  if (await page.locator(".bg-muted").count()) ok("课程块走 bg-muted token"); else fail("缺 bg-muted");

  // 7) 🚫 红线锚点仍在（onInvalid scrollIntoView 依赖；结构去重最易误伤处）
  const anchors = ["#parentName", "#parentIdNo", "#parentMobile", "#parentRelation", "#studentGender", "#signatureData"];
  let anchorOk = true;
  for (const a of anchors) { if (!(await page.locator(a).count())) { anchorOk = false; fail(`缺 id 锚点 ${a}`); } }
  if (anchorOk) ok("全部字段 id 锚点保留（onInvalid 依赖，结构去重未误伤）");

  // 8) 签名 canvas 仍在（合并后组件契约不变）
  if (await page.locator("#signatureData canvas").count()) ok("签名 canvas 渲染（合并组件 onSignatureChange 契约不变）"); else fail("缺签名 canvas");

  // ============ 失效态（品牌化 NotFound）============
  const page2 = await ctx.newPage();
  await page2.goto(`${BASE}/sign/order/__nonexistent_test__`);
  const nf = await page2.getByText("订单不存在或已失效").first().waitFor({ timeout: 15000 }).then(() => true).catch(() => false);
  if (nf) ok("失效态：显示「订单不存在或已失效」"); else fail("失效态未渲染");
  if (await page2.getByText(/课程顾问/).count()) ok("失效态含引导文案（联系课程顾问，非裸文字）"); else fail("失效态缺引导文案");

  console.log(failed === 0 ? "\n🎉 公共签约页打磨 dev 验证全绿" : `\n⚠️ ${failed} 项未通过`);
  await browser.close();
  process.exit(failed === 0 ? 0 : 1);
})();
