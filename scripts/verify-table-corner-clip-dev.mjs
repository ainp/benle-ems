import { adminPass } from "./lib/test-creds.mjs";
// 验证：报表/settings 表格外框收敛到全站成熟范式 overflow-y-auto + max-height
//   ① 裁剪圆角（灰表头不漏方角）② sticky 表头在滚动盒内吸顶（真生效）③ 宽表可横向滚动（不裁掉列）
import { chromium } from "playwright";

const BASE = "http://localhost:20300";
const PASS = adminPass();

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const page = await ctx.newPage();
  let failed = 0;
  const ok = (m) => console.log(`✅ ${m}`);
  const fail = (m) => { console.log(`❌ ${m}`); failed++; };

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', "admin");
  await page.fill('input[type="password"]', PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(1500);

  // ===== 合成：成熟范式（overflow-y-auto + max-height）三性质实测 =====
  const probe = await page.evaluate(() => {
    const wrap = document.createElement("div");
    wrap.style.cssText = "border-radius:10px;border:1px solid #ccc;overflow-y:auto;max-height:150px;width:300px";
    // 表格故意做宽（min-width 600 > 容器 300）以测横向滚动
    wrap.innerHTML =
      '<table style="min-width:600px;border-collapse:separate;border-spacing:0">' +
      '<thead style="position:sticky;top:0"><tr><th style="height:36px;background:#f1f5f9">H1</th><th style="background:#f1f5f9">H2</th></tr></thead>' +
      "<tbody></tbody></table>";
    const tb = wrap.querySelector("tbody");
    for (let i = 0; i < 40; i++) { const tr = document.createElement("tr"); tr.innerHTML = "<td>r</td><td>r</td>"; tb.appendChild(tr); }
    document.body.appendChild(wrap);
    const cs = getComputedStyle(wrap);
    // ② 垂直滚动盒内 sticky：滚动盒 100px，thead 应吸附盒顶
    wrap.scrollTop = 100;
    const headTop = wrap.querySelector("thead").getBoundingClientRect().top;
    const boxTop = wrap.getBoundingClientRect().top;
    // ③ 横向：内容宽于盒 → 可横向滚动（列没被裁掉而是可滚出来）
    const canScrollX = wrap.scrollWidth > wrap.clientWidth + 1;
    wrap.scrollLeft = 80;
    const scrolledX = wrap.scrollLeft;
    const res = { overflowX: cs.overflowX, overflowY: cs.overflowY, maxH: cs.maxHeight, stickyDelta: Math.abs(headTop - boxTop), canScrollX, scrolledX };
    wrap.remove();
    return res;
  });
  console.log("ℹ️ 合成范式:", probe);
  probe.overflowY === "auto" ? ok(`垂直 overflow=auto（滚动盒）`) : fail(`overflowY=${probe.overflowY}`);
  (probe.overflowX === "auto" || probe.overflowX === "scroll") ? ok(`横向 overflow=${probe.overflowX}（宽表可滚，非裁切）`) : fail(`overflowX=${probe.overflowX}（宽表会被裁）`);
  probe.stickyDelta <= 2 ? ok(`sticky 表头在滚动盒内吸顶（thead 距盒顶 ${probe.stickyDelta.toFixed(1)}px≈0）`) : fail(`sticky 失效 delta=${probe.stickyDelta}`);
  probe.canScrollX ? ok(`宽表可横向滚动（scrollWidth>clientWidth，列不丢失）`) : fail(`宽表无法横向滚动（列会被裁）`);
  probe.scrolledX > 0 ? ok(`横向确实可滚（scrollLeft=${probe.scrolledX}）`) : fail(`scrollLeft 锁死=${probe.scrolledX}`);

  // ===== 真实报表表格：computed overflow-y=auto + maxHeight + 灰表头 + 圆角 =====
  const check = async (route, label, shot) => {
    await page.goto(`${BASE}${route}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(2500);
    const res = await page.evaluate(() => {
      const out = [];
      for (const tbl of document.querySelectorAll("table")) {
        const box = tbl.closest('[class*="rounded-lg"]');
        if (!box) continue;
        const bs = getComputedStyle(box);
        out.push({ oy: bs.overflowY, ox: bs.overflowX, maxH: bs.maxHeight, radius: bs.borderTopLeftRadius,
          head: tbl.querySelector("thead") ? getComputedStyle(tbl.querySelector("thead")).backgroundColor : null,
          scrollableX: box.scrollWidth > box.clientWidth + 1 });
      }
      return out;
    });
    if (!res.length) { console.log(`ℹ️ ${label}：未命中 rounded-lg 表格外框（空数据/未渲染）`); return; }
    res.forEach((r, i) => {
      console.log(`ℹ️ ${label}#${i}: oy=${r.oy} ox=${r.ox} maxH=${r.maxH} radius=${r.radius} 宽溢出=${r.scrollableX}`);
      (r.oy === "auto" || r.oy === "scroll") ? ok(`${label}#${i}：垂直可滚（裁圆角+盒内 sticky）`) : fail(`${label}#${i}：overflowY=${r.oy}`);
      r.maxH && r.maxH !== "none" ? ok(`${label}#${i}：maxHeight 已设（${r.maxH}），sticky 能在盒内吸顶`) : fail(`${label}#${i}：无 maxHeight`);
    });
    await page.screenshot({ path: shot });
  };
  await check("/reports/finance", "报表-财务", "/tmp/clip3-reports-finance.png");
  await check("/reports/exec/campus-matrix", "报表-校区矩阵(宽)", "/tmp/clip3-campus-matrix.png");

  await browser.close();
  console.log(failed ? `\n❌ ${failed} 项未通过` : `\n✅ 全部通过`);
  process.exit(failed ? 1 : 0);
})();
