/**
 * migrate-all.ts — 顶层「一键全迁」编排器（P3）
 *
 * 在 migrate-campus.ts（单校区编排）之上再封一层：按 campus-config 依赖序遍历多校区，
 * 复用 migrate-campus 作子编排（spawn），把「整套校区干净一把迁」收敛成一条命令。
 *
 *   npx tsx scripts/migrate-legacy/migrate-all.ts                          # 全量 dry-run（dev）
 *   npx tsx scripts/migrate-legacy/migrate-all.ts --list                   # 只打印计划，不执行
 *   npx tsx scripts/migrate-legacy/migrate-all.ts --depts=114              # 仅 114（试跑）dry-run
 *   npx tsx scripts/migrate-legacy/migrate-all.ts --depts=114 --apply      # 仅 114 apply（dev）
 *   npx tsx scripts/migrate-legacy/migrate-all.ts --apply --prod           # 全量 apply（prod，自动 pg_dump）
 *   npx tsx scripts/migrate-legacy/migrate-all.ts --from-dept=121 --apply  # 从 121 断点续跑
 *   npx tsx scripts/migrate-legacy/migrate-all.ts --sweep-only --apply     # 仅跑借读补迁 sweep（失败续跑/增量补齐）
 *
 * 设计要点：
 *  - 复用而非重写：每个 dept 仍 spawn `migrate-campus.ts --dept=N`，10 阶段 DAG / idmap 衔接 /
 *    对账 / RLS 门禁 / prod 前置守卫全部沿用 migrate-campus，本层只管「多 dept 的顺序、catalog、
 *    一次 pg_dump、汇总、断点续跑」。
 *  - catalog 全局唯一（平台级 06_products）：约定由首个执行的 dept 带 --include-products 建
 *    342 历史目录 + idmap，其余 dept 复用。检测点 = _idmap/06_products.<target>.json 是否存在：
 *    已存在（前次已建/已迁）→ 谁都不再 --include-products；不存在 → 本次首个 dept 负责建。
 *    （seed 18 活跃 SKU 由 seed-data 拥有，06_products section 4 仅归档 idmap 追踪行，绝不碰 seed-*。）
 *  - 全程一次 pg_dump：prod+apply 下只让首个 dept 的首阶段做整库快照（migrate-campus 默认行为），
 *    其余 dept 透传顶层 --skip-backup（migrate-campus 据此连首阶段也跳过）。pg_dump 整库，
 *    任一时点快照都是有效回滚点；中途失败用 --from-dept=N 续跑（其首个 dept 会补一次快照）。
 *  - 失败即停：首个非 0 退出码立即中止，打印 --from-dept 续跑提示（不静默跳过）。
 *  - 跨校区借读 sweep（lessons #267）：逐 dept 跑完整链时，前序 dept 的 08b/08e/08f 看不到后序
 *    dept 的 03 idmap → 借读生（班在 A、学籍挂后序 B）被漏。故全部主链跑完后，统一对已迁 dept
 *    跑 08b/08e/08f --orphans-only 纯增量补迁（全局 idmap 此刻齐备，幂等只补漏不碰存量）。仅 apply 执行。
 *  - sweep 失败的安全恢复：sweep 是 45 次 spawn 串行（prod 易遇隧道瞬断 #264）。失败后【绝不能】
 *    靠重跑整个 migrate-all 重试——不带 --force-rerun 会被 08a #266 守卫拦死、带 --force-rerun 会
 *    破坏性重迁全部 dept。故提供 --sweep-only：跳过主链、仅跑 sweep（纯增量幂等、已补部分自动跳过），
 *    既是失败续跑入口、也是「增量加 dept 后单独补齐借读」入口。sweep-only --prod --apply 时首个
 *    spawn 自做整库 pg_dump（独立运行无主链快照兜底）。
 */
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { CAMPUS_CONFIG, getCampusConfig, isDirect } from "./campus-config";
import { reviewedAliasFile, countUnreviewedAutoAliases, loadReviewedEntries } from "./lib/reviewed-alias";
// 注：import etl 同时触发其 `config({path:".env.development.local"})` → dev 下本编排器进程也能拿到 DIRECT_URL
import { getPrisma, getLegacyConn, checkSchoolDictReadiness } from "./lib/etl";
import { findRealSchoolNamesForDept } from "./lib/school-noise";

// 平台级 catalog 约定由此 dept 优先构建（项目历来 smoke 基准 / 字典最全 / catalog 模板）。
// 仅影响「执行顺序」——把它排在最前，使其成为 catalog-builder；功能上任一 dept 都能建。
const CATALOG_BUILDER_DEPT = 114;

// ========== 参数 ==========
const argv = process.argv.slice(2);
const apply = argv.includes("--apply");
const prod = argv.includes("--prod");
const list = argv.includes("--list");
// --sweep-only：跳过主迁移链，仅跑「跨校区借读全局兜底补迁 sweep」（08b/08e/08f --orphans-only）。
//   用途：① sweep 段中途失败（如 prod 隧道瞬断 #264）后的【独立安全续跑】——纯增量幂等、不碰主迁移、
//   已补部分自动跳过；② 增量新增 dept 后单独补齐借读关系。绝不能用「重跑整个 migrate-all」来重试 sweep
//   （不带 --force-rerun 会被 08a 的 #266 守卫拦在主链；带 --force-rerun 会破坏性重迁全部 dept）。
const sweepOnly = argv.includes("--sweep-only");
const target: "dev" | "prod" = prod ? "prod" : "dev";

// ========== 严格参数校验（拒绝静默接受非法参数/值 → 防迁移范围被误改）==========
// 陷阱 1：migrate-campus 用【单数】--dept=N，本工具用【复数】--depts=N。凭肌肉记忆敲单数 --dept=114
//   匹配不到 --depts=，被静默当成「未传 --depts」→ 默认全量 10 校区（prod 上想迁 1 个却迁全部）。
// 陷阱 2：取值参数取首个=之后的【全部】内容（slice，非 split("=")[1]），否则 --depts=114=115 会被截成 114 静默吞掉 115。
// 陷阱 3：同一取值参数重复传（--depts=114 --depts=113）→ 拒绝，不用 argv.find 静默取首个丢其余。
// 故：任何 -- 开头但不在白名单 / 裸位置参数 / 重复取值参数，一律 fail-fast；取值再过 /^\d+$/ 强校验。
const KNOWN_FLAGS = new Set(["--apply", "--prod", "--list", "--force-rerun", "--sweep-only"]);
const KNOWN_PREFIXES = ["--depts=", "--from-dept="];
const unknownArgs = argv.filter((a) => !KNOWN_FLAGS.has(a) && !KNOWN_PREFIXES.some((p) => a.startsWith(p)));
if (unknownArgs.length) {
  console.error(`❌ 无法识别的参数：${unknownArgs.join(", ")}`);
  console.error(`   合法参数：--apply  --prod  --list  --depts=<N[,N...]>  --from-dept=<N>`);
  console.error(`   ⚠️ 本工具用【复数】--depts=（如 --depts=114）；单数 --dept= 是 migrate-campus 的参数，此处无效。`);
  process.exit(1);
}
// 取值参数不得重复（argv.find 只取首个会静默丢弃其余 → 范围被误判）
const deptsArgs = argv.filter((a) => a.startsWith("--depts="));
const fromDeptArgs = argv.filter((a) => a.startsWith("--from-dept="));
if (deptsArgs.length > 1) {
  console.error(`❌ --depts= 只能出现一次，收到 ${deptsArgs.length} 个：${deptsArgs.join("  ")}（合并写成 --depts=114,113）`);
  process.exit(1);
}
if (fromDeptArgs.length > 1) {
  console.error(`❌ --from-dept= 只能出现一次，收到 ${fromDeptArgs.length} 个：${fromDeptArgs.join("  ")}`);
  process.exit(1);
}
const deptsArg = deptsArgs[0];
const fromDeptArg = fromDeptArgs[0];

// ========== 解析 dept 执行序 ==========
// Object.keys 对数字键按升序返回；再把 catalog-builder 提到最前（其余保持升序，dept 间无相互依赖）。
const allDepts = Object.keys(CAMPUS_CONFIG)
  .map(Number)
  .sort((a, b) => (a === CATALOG_BUILDER_DEPT ? -1 : b === CATALOG_BUILDER_DEPT ? 1 : a - b));

let depts = allDepts;

// --depts=114,113 子集（按上面的全序过滤，保持 catalog-builder 优先）
if (deptsArg) {
  const rawValue = deptsArg.slice("--depts=".length);
  // 全空（--depts= 或纯空白）
  if (rawValue.trim() === "") {
    console.error("❌ --depts= 为空，请给合法 dept（如 --depts=114 或 --depts=114,113）");
    process.exit(1);
  }
  // 不 filter 空 token：首/尾/连续逗号（--depts=114, / --depts=,114 / --depts=114,,113）产生的空 token
  // 是 malformed（多半是漏填某个 dept 的笔误）→ 显式拒绝暴露，绝不静默吞掉 → 防迁移范围被误判
  const tokens = rawValue.split(",").map((s) => s.trim());
  if (tokens.some((t) => t === "")) {
    console.error(`❌ --depts=「${rawValue}」含空 token（多余/首尾/连续逗号），请写成 --depts=114 或 --depts=114,113`);
    process.exit(1);
  }
  // 非纯数字 token（如 --depts=114,abc / --depts=114x）一律拒绝
  const badTokens = tokens.filter((s) => !/^\d+$/.test(s));
  if (badTokens.length) {
    console.error(`❌ --depts 含非法 token：${badTokens.join(", ")}（每个须为纯数字 dept_id）`);
    process.exit(1);
  }
  const subset = new Set(tokens.map((s) => parseInt(s, 10)));
  for (const d of subset) if (!allDepts.includes(d)) {
    console.error(`❌ --depts 含未登记 dept=${d}；campus-config 已登记：${allDepts.join(", ")}`);
    process.exit(1);
  }
  depts = allDepts.filter((d) => subset.has(d));
}

// --from-dept=N 断点续跑：从该 dept（含）起
if (fromDeptArg) {
  const raw = fromDeptArg.slice("--from-dept=".length).trim();
  if (!/^\d+$/.test(raw)) {
    console.error(`❌ --from-dept=${raw} 非法（须为纯数字 dept_id）`);
    process.exit(1);
  }
  const fromD = parseInt(raw, 10);
  const idx = depts.indexOf(fromD);
  if (idx < 0) {
    console.error(`❌ --from-dept=${fromD} 不在本次执行序中：${depts.join(", ")}`);
    process.exit(1);
  }
  depts = depts.slice(idx);
}

// 校验全部已在 config 登记（未登记 throw，提示先补 campus-config.ts）
depts.forEach(getCampusConfig);

// ========== catalog 检测：本次是否需要某个 dept 带 --include-products ==========
const IDMAP_DIR = join(process.cwd(), "scripts", "migrate-legacy", "_idmap");
const catalogIdmapExists = existsSync(join(IDMAP_DIR, `06_products.${target}.json`));
// 平台级 catalog idmap 缺失 → 本次首个执行的 dept 负责建（--include-products）；已存在 → 谁都不再建。
let needCatalog = !catalogIdmapExists;

// ========== 打印总计划 ==========
console.log("█".repeat(76));
console.log(`  一键全迁编排器  目标库=${target.toUpperCase()}  模式=${apply ? "🔴 APPLY" : "🟢 DRY-RUN"}${sweepOnly ? "  🔁 SWEEP-ONLY（仅借读补迁，跳过主迁移链）" : ""}`);
console.log(`  本次校区（${depts.length}）：${depts.join(", ")}${fromDeptArg ? `  断点续跑 from=${fromDeptArg.split("=")[1]}` : ""}`);
console.log("█".repeat(76));

let firstDept = true;
if (sweepOnly) {
  console.log(`\n🔁 sweep-only：不跑主迁移链；待全部 dept 的 03/08a idmap 齐备后，对已迁 dept 跑 08b/08e/08f --orphans-only 补借读（纯增量幂等）。`);
} else {
  console.log(
    `  catalog：` +
      (catalogIdmapExists
        ? `06_products.${target}.json 已存在 → 全部 dept 复用（不重建目录）`
        : `06_products.${target}.json 不存在 → 首个执行 dept 将 --include-products 建 342 历史目录 + idmap（seed 18 活跃 SKU 不动）`)
  );
  console.log(`\n📋 dept 执行计划：`);
  for (const dept of depts) {
    const cfg = getCampusConfig(dept);
    const buildsCatalog = firstDept && needCatalog;
    const skipBackup = prod && apply && !firstDept;
    console.log(
      `   ${firstDept ? "▶ 首迁" : "▷ 续迁"}  dept=${String(dept).padEnd(4)} ${cfg.orgName} / ` +
        `${isDirect(cfg) ? "直营·HQ" : `加盟·${cfg.orgCode}`}  «${cfg.campusName}»` +
        `${buildsCatalog ? "  [建 catalog --include-products]" : ""}` +
        `${skipBackup ? "  [复用前序快照 --skip-backup]" : prod && apply ? "  [本 dept 做整库 pg_dump]" : ""}`
    );
    firstDept = false;
  }
  console.log(`\n  🏛  收口  总部 dept=100 员工（org 根/非校区）：主链后自动跑 02h_hq_staff —— apply 时建漏迁总部员工 + 挂全部 HQ 直营校区（幂等自愈）`);
}

// ========== prod 批量前置守卫 + 逐 dept spawn（async：④ SchoolDict 就绪检查需查目标库）==========
// migrate-campus 已对【单 dept】做同等 prod 前置守卫（①minSchoolHits ②复核表存在 ③无 auto ④SchoolDict 就绪 ⑤noiseOnly 自证）。
// 但多 dept 一把迁移时若仅靠各 dept spawn 时自查，会「dept1 整段迁完、轮到 dept3 才发现前提缺失而中止」——
// dept1 虽完整、却是本可避免的无谓 prod 写入。故迁第一个 dept 之前，对【全部】待迁 dept 统一预检
// （与单 dept 守卫同条件），任一不满足 → 整体拒绝，零写入。④ 需查目标库（异步），故整体放 async IIFE。
type Result = { dept: number; status: "ok" | "fail"; ms: number };

(async () => {
  const results: Result[] = [];

  // sweep-only：跳过 03_students 前置守卫（SchoolDict/别名表那套是给学生迁移用的，与借读补迁无关）
  if (!sweepOnly && apply && prod) {
    const batchErrors: string[] = [];
    // ④ SchoolDict 就绪需连 prod；--list 且未开隧道则跳过 dict 检查（①②③ 文件静态检查不受影响）
    const skipDictByList = list && !process.env.PROD_DIRECT_URL;
    if (skipDictByList) {
      console.log(`\nℹ️  --list 预览：未设 PROD_DIRECT_URL，跳过 SchoolDict 就绪检查（实际 --prod --apply 时强制校验字典已 UI 导入）`);
    }
    const prisma = skipDictByList ? null : getPrisma({ apply, target: "prod", phase: "preflight", deptId: depts[0], skipBackup: true });
    // ⑤ noiseOnly 自证需查旧库：批次含 noiseOnly dept 才开 legacy 连接（与 migrate-campus 单 dept 自证同条件，
    //   但提前到「写第一个 dept 之前」对【全部】noiseOnly dept 统一自证，避免写完前面校区才在后面 noiseOnly dept 失败）。
    const legacy = depts.some((d) => getCampusConfig(d).noiseOnly) ? await getLegacyConn() : null;
    try {
      for (const dept of depts) {
        const cfg = getCampusConfig(dept);
        if (cfg.minSchoolHits <= 0 && !cfg.noiseOnly) {
          batchErrors.push(`dept=${dept}（${cfg.campusName}）：minSchoolHits=${cfg.minSchoolHits} 未标定 → 先 dev 跑命中、按 ×~0.9 回填`);
        }
        // ⑤ noiseOnly 自证：查旧库证明全噪声，检出真实校名即拒绝（防 flag 误设/退化被 0 命中静默放行）。
        if (cfg.noiseOnly && legacy) {
          const realNames = await findRealSchoolNamesForDept(legacy, dept);
          if (realNames.length > 0) {
            batchErrors.push(`dept=${dept}（${cfg.campusName}）：标了 noiseOnly=true 但旧库源头检出 ${realNames.length} 个真实校名（如 ${realNames.slice(0, 5).join("/")}）→ 去掉 noiseOnly，按常规 03b 复核 + dev 命中×0.9 标定 minSchoolHits`);
          }
        }
        const file = reviewedAliasFile(dept);
        const fname = file.split("/").pop();
        if (!existsSync(file)) {
          batchErrors.push(`dept=${dept}（${cfg.campusName}）：缺少人工复核别名表 ${fname} → 先 03b_build_school_alias --dept=${dept} 生成草稿、人工复核`);
          continue; // 缺表 → 无法读映射做 dict 就绪检查，跳过本 dept 后续检查
        }
        if (countUnreviewedAutoAliases(file) > 0) {
          batchErrors.push(`dept=${dept}（${cfg.campusName}）：${fname} 含未复核机器 auto 映射（note=auto:*，lessons #229）→ 人工核对后去 auto: 前缀或移除`);
        }
        // noiseOnly 不变量①（前置 hoist）：全噪声校区 reviewed 必空，非空 → 03_students stage 内抛 ① → 写完前面校区/01·02 半迁移。
        if (cfg.noiseOnly) {
          const reviewedN = loadReviewedEntries(file).length;
          if (reviewedN > 0) batchErrors.push(`dept=${dept}（${cfg.campusName}）：标了 noiseOnly=true 但 reviewed 非空（${reviewedN} 条）→ 全噪声校区 reviewed 应为空（仅 QS/ZW 进 discard）`);
        }
        // ④ SchoolDict 就绪（查目标库；prisma 为 null = --list 无隧道已跳过）
        if (prisma) {
          const { reviewedCount, dictCount, missing } = await checkSchoolDictReadiness(prisma, cfg.city, dept);
          if (dictCount === 0) {
            batchErrors.push(`dept=${dept}（${cfg.campusName}）：目标库 city=「${cfg.city}」SchoolDict 为 0 条 → 字典未导入，先在【系统设置→学校字典】UI 导入该城市字典（唯一权威源）`);
          } else if (missing.length > 0) {
            const sample = missing.slice(0, 5).map((e) => `${e.dirty}→${e.name}(${e.level})`).join("；");
            batchErrors.push(`dept=${dept}（${cfg.campusName}）：reviewed ${missing.length}/${reviewedCount} 条映射在 SchoolDict(city=${cfg.city},${dictCount}条)找不到 → 字典缺失/城市导错/规范名不一致。样本：${sample}${missing.length > 5 ? " …" : ""}`);
          }
        }
      }
    } finally {
      if (prisma) await prisma.$disconnect();
      if (legacy) await legacy.end();
    }
    if (batchErrors.length) {
      console.error(`\n❌ prod 批量前置守卫未通过，已拒绝启动（未写入任何 dept，避免无谓 prod 写入 / 跨阶段半迁移态）：`);
      for (const e of batchErrors) console.error(`   · ${e}`);
      process.exit(1);
    }
    // 成功文案须如实反映 dict 检查是否真跑过：--list 无隧道跳过时绝不宣称「SchoolDict 就绪」（否则误导用户以为字典已校验）
    if (skipDictByList) {
      console.log(`\n✅ prod 批量前置守卫通过（文件静态项）：${depts.length} 个 dept 的 minSchoolHits / 复核别名表前提齐备。`);
      console.log(`   ⚠️ SchoolDict 就绪【未校验】（--list 无 PROD_DIRECT_URL 已跳过）——实际 --prod --apply 时才会连目标库强制校验字典。`);
    } else {
      console.log(`\n✅ prod 批量前置守卫通过：${depts.length} 个 dept 的 minSchoolHits / 复核别名表 / SchoolDict 就绪前提齐备。`);
    }
  }

  if (list && !sweepOnly) {
    console.log(`\n（--list 仅打印计划，未执行）`);
    process.exit(0);
  }

  // ========== 逐 dept spawn migrate-campus（sweep-only 跳过整个主迁移链）==========
  if (!sweepOnly) {
    firstDept = true;
    for (const dept of depts) {
      const args = ["tsx", "scripts/migrate-legacy/migrate-campus.ts", `--dept=${dept}`];
      if (apply) args.push("--apply");
      if (prod) args.push("--prod");
      if (argv.includes("--force-rerun")) args.push("--force-rerun"); // 透传给 migrate-campus（再传给 08e/08f）
      // catalog：本次首个执行 dept 且 catalog idmap 缺失 → 建目录（建完置 needCatalog=false，后续 dept 复用）
      if (firstDept && needCatalog) {
        args.push("--include-products");
        needCatalog = false;
      }
      // 全程一次 pg_dump：首个 dept 让 migrate-campus 自备份，其余 dept 透传 --skip-backup（连首阶段也跳过）
      if (prod && apply && !firstDept) args.push("--skip-backup");

      const cfg = getCampusConfig(dept);
      console.log(`\n${"▓".repeat(76)}`);
      console.log(`▓▓ dept=${dept}  ${cfg.orgName} «${cfg.campusName}»   (${results.length + 1}/${depts.length})`);
      console.log(`${"▓".repeat(76)}`);

      const t0 = Date.now();
      const r = spawnSync("npx", args, { stdio: "inherit", encoding: "utf8" });
      const ms = Date.now() - t0;

      if (r.status !== 0) {
        results.push({ dept, status: "fail", ms });
        console.error(`\n❌ dept=${dept} 迁移失败（退出码 ${r.status}），一键全迁中止。`);
        console.error(
          `   修复后断点续跑：npx tsx scripts/migrate-legacy/migrate-all.ts --from-dept=${dept}` +
            `${apply ? " --apply" : ""}${prod ? " --prod" : ""}`
        );
        printSummary(results);
        process.exit(1);
      }
      results.push({ dept, status: "ok", ms });
      firstDept = false;
    }
  }

  // ========== 总部(dept=100)员工收口 02h_hq_staff（org 根/非校区，独立于校区主链）==========
  // 总部员工 dept_id=100 是 org 根(非校区)、零业务引用 → 装不进 per-dept 校区模型，也不会被任何校区
  // 主链的业务并集捞入 → 必须独立收口（lessons #301）。依赖「全部 HQ 直营校区已建」（主链跑完即满足），
  // 故置于主链之后。仅【正常全迁 apply】执行：sweep-only 是借读专用入口(跳过)；dry-run 无真实校区/账号(跳过)。
  // 幂等自愈：已存在账号复用不重建、补挂当前全部直营校区 → --depts 子集/增量迁校区后再跑都安全。
  if (!sweepOnly && apply) {
    console.log(`\n${"█".repeat(76)}`);
    console.log(`  🏛  总部(dept=100)员工收口 02h_hq_staff（org 根/非校区；挂全部 HQ 直营校区）`);
    console.log(`${"█".repeat(76)}`);
    const hqArgs = ["tsx", "scripts/migrate-legacy/02h_hq_staff.ts", "--apply"];
    if (prod) hqArgs.push("--prod");
    if (prod && apply) hqArgs.push("--skip-backup"); // 复用主链整库快照（首 dept 已 pg_dump）
    const hr = spawnSync("npx", hqArgs, { stdio: "inherit", encoding: "utf8" });
    if (hr.status !== 0) {
      console.error(`\n❌ 总部员工收口 02h_hq_staff 失败（退出码 ${hr.status}），一键全迁中止。`);
      console.error(`   修复后单独补跑（幂等，不影响已迁校区）：`);
      console.error(`      npx tsx scripts/migrate-legacy/02h_hq_staff.ts --apply${prod ? " --prod" : ""}`);
      printSummary(results);
      process.exit(1);
    }
    console.log(`\n✅ 总部员工收口完成（02h_hq_staff）。`);
  }

  // ========== 跨校区借读「全局兜底」补迁 sweep（lessons #267，Codex stop-time 二修）==========
  // 根因：08b/08e/08f 用【全局】03_students idmap 解析「借读生」（班级在 dept A、学籍挂 dept B，
  //   本校区 idmap 无该生→连到其所属 dept 已建 Student）。但本编排器【逐 dept 跑完整链】——
  //   dept A 的 08b 执行时，排在其后的 dept B 的 03 idmap 尚未生成，全局兜底命中不了 →
  //   A 班里学籍挂【后序】dept 的借读生被 skip = 永久丢数据（仅"最后一个 dept"能看到全部 idmap）。
  // 修复：全部 dept 主链跑完（所有 03 idmap 齐备）后，对【已迁全部 dept】统一跑 08b/08e/08f
  //   --orphans-only 纯增量补迁——此时全局 idmap 完整，借读关系全部解析；--orphans-only 幂等
  //   （08b 已存在跳过 / 08e no@unique 去重只插缺失 / 08f updateMany(classId:null) 只填未选班期），
  //   只补漏、不碰存量、跳过 #266 破坏性守卫。对【全量首迁】与【增量加 dept】两种场景的双向遗漏都兜底。
  // 执行条件：apply（正常全迁的收口段）或 sweep-only（独立补迁/失败续跑）。dry-run 全迁不跑（无本轮 idmap）。
  if (apply || sweepOnly) {
    const idmapFile = (phase: string, d: number) =>
      join(IDMAP_DIR, `${phase}.${target}${d === CATALOG_BUILDER_DEPT ? "" : `.d${d}`}.json`);
    const hasIdmaps = (d: number) =>
      existsSync(idmapFile("08a_classes", d)) && existsSync(idmapFile("03_students", d));
    // sweep 范围的两种语义（保证「计划 == 实际执行」）：
    //   · sweep-only：尊重【本次解析的校区范围】depts（--depts/--from-dept 过滤后的集合），用户显式控制扫哪些。
    //   · 正常全迁收口：用 allDepts——因为 --from-dept 续跑时 depts 只含续跑切片（如 [121..127]），
    //     而前序 114-120 是失败前原始运行迁的、从没跑到收口 sweep；只扫 depts 会漏它们 →
    //     正常模式必须扫【全部已迁 dept】做全局收口（双向借读 + 续跑前序 dept 都覆盖）。
    // 二者都再过滤 08a+03 idmap 双落库（未迁 dept 自动排除不报错）。
    const sweepBase = sweepOnly ? depts : allDepts;
    const sweepDepts = sweepBase.filter(hasIdmaps);
    const SWEEP_STAGES = ["08b_class_students", "08e_attendances", "08f_backfill_period_classid"];
    console.log(`\n${"█".repeat(76)}`);
    console.log(`  🔁 跨校区借读全局兜底补迁 sweep（lessons #267）${sweepOnly ? " — SWEEP-ONLY 独立运行" : ""}`);
    if (sweepOnly) {
      console.log(`     范围=本次解析的校区中已迁的 ${sweepDepts.length} 个：${sweepDepts.join(", ")}（08b/08e/08f --orphans-only）`);
      // 请求了但未迁移（缺 idmap）的 dept 显式告警，绝不静默吞掉（防用户以为扫了实际没扫）
      const dropped = depts.filter((d) => !hasIdmaps(d));
      if (dropped.length) console.warn(`     ⚠️ 跳过未迁移（缺 08a/03 idmap）的请求 dept：${dropped.join(", ")}`);
      console.log(`     ℹ️ 默认（不带 --depts/--from-dept）扫全部已迁 dept = 完整双向收口；带范围则仅扫该范围（你自负完整性）。`);
    } else {
      console.log(`     对【全部已迁 ${sweepDepts.length} 个 dept】跑 08b/08e/08f --orphans-only（全局收口：含本次迁移范围外/续跑前序的已迁校区，确保双向借读完整）`);
    }
    console.log(`${"█".repeat(76)}`);
    if (sweepDepts.length === 0) {
      console.error(`\n❌ sweep 范围为空：本次范围内无 08a+03 idmap 双双落库的 dept。${sweepOnly ? "sweep-only 需在目标 dept 主迁移完成后运行。" : ""}`);
      if (sweepOnly) process.exit(1);
    }
    // --sweep-only --list：仅打印将补迁的 dept，不执行
    if (sweepOnly && list) {
      console.log(`\n（--list 仅打印 sweep 计划，未执行）将补迁 dept：${sweepDepts.join(", ")}`);
      process.exit(0);
    }
    // pg_dump：正常全迁的 sweep 段——主链首 dept 已整库快照，全部 --skip-backup 复用。
    //   sweep-only --prod --apply——本轮无主链快照，让【首个】sweep spawn 自做整库 pg_dump（其余 --skip-backup）。
    let sweepNeedsOwnBackup = sweepOnly && prod && apply;
    for (const dept of sweepDepts) {
      const cfg = getCampusConfig(dept);
      for (const stage of SWEEP_STAGES) {
        const sargs = ["tsx", `scripts/migrate-legacy/${stage}.ts`, `--dept=${dept}`, "--orphans-only"];
        if (apply) sargs.push("--apply"); // sweep-only dry-run 则各脚本走预览（不写库）
        if (prod) sargs.push("--prod");
        if (prod && apply) {
          if (sweepNeedsOwnBackup) sweepNeedsOwnBackup = false; // 首个 spawn 不加 --skip-backup → 自建快照
          else sargs.push("--skip-backup");
        }
        const sr = spawnSync("npx", sargs, { stdio: "inherit", encoding: "utf8" });
        if (sr.status !== 0) {
          // 续跑范围 = 本次 sweepDepts 中【失败 dept 起的剩余切片】，严格不超出本次范围（绝不用 --from-dept
          // 或裸 --sweep-only——前者按 allDepts 切片、后者扩成全部，都会突破用户用 --depts 限定的范围）。
          const resumeDepts = sweepDepts.slice(sweepDepts.indexOf(dept));
          console.error(`\n❌ 借读补迁 sweep 失败：dept=${dept}（${cfg.campusName}）${stage}（退出码 ${sr.status}），中止。`);
          // 续跑命令【保持本次 apply/dry-run 模式】——dry-run 预览失败绝不能在提示里塞 --apply 把只读升级成写库。
          console.error(`   ✅ 安全${apply ? "续跑" : "重跑预览（dry-run，不写库）"}（纯增量幂等、不碰主迁移、已补部分自动跳过、严格落在本次范围内）：`);
          console.error(`      npx tsx scripts/migrate-legacy/migrate-all.ts --sweep-only --depts=${resumeDepts.join(",")}${apply ? " --apply" : ""}${prod ? " --prod" : ""}`);
          console.error(`      （本次范围剩余 ${resumeDepts.length} 个 dept；幂等，重跑已补的只会被跳过）`);
          console.error(`   ⚠️ 切勿用「重跑整个 migrate-all」重试 sweep：不带 --force-rerun 会被 08a #266 守卫拦在主链；带 --force-rerun 会破坏性重迁全部 dept。`);
          if (!sweepOnly) printSummary(results);
          process.exit(1);
        }
      }
    }
    console.log(`\n✅ 借读补迁 sweep 完成：${sweepDepts.length} 个 dept × 3 阶段（08b/08e/08f）${apply ? "--orphans-only" : "--orphans-only（dry-run 预览）"}。`);

    // ===== 08g 欠费在读学员退课收尾（守卫）=====
    // sweep 在主链之后补入「跨校区借读」在读成员 + 回填其期 consumedHours，这批可能欠费（剩余<扣课时），
    //   主链阶段的 08g 跑在 sweep 之前看不到它们 → 此处对全部已迁 dept 再跑一次 08g（全量幂等扫描，非 orphans）。
    //   只 apply 执行（dry-run sweep 未写库无意义）；幂等：仅命中「在读且所有在班期剩余<扣课时」者，重跑安全。
    if (apply) {
      console.log(`\n${"█".repeat(76)}\n  🛡 08g 欠费在读学员退课收尾：对 ${sweepDepts.length} 个 dept 全量幂等扫描\n${"█".repeat(76)}`);
      for (const dept of sweepDepts) {
        const cfg = getCampusConfig(dept);
        const gargs = ["tsx", "scripts/migrate-legacy/08g_detach_underfunded_class_students.ts", `--dept=${dept}`, "--apply"];
        if (prod) gargs.push("--prod", "--skip-backup"); // 主链/sweep 首 spawn 已整库快照
        const gr = spawnSync("npx", gargs, { stdio: "inherit", encoding: "utf8" });
        if (gr.status !== 0) {
          console.error(`\n❌ 08g 退课收尾失败：dept=${dept}（${cfg.campusName}）（退出码 ${gr.status}），中止。`);
          console.error(`   ✅ 安全续跑（幂等、不碰其它）：npx tsx scripts/migrate-legacy/08g_detach_underfunded_class_students.ts --dept=${dept} --apply${prod ? " --prod" : ""}`);
          if (!sweepOnly) printSummary(results);
          process.exit(1);
        }
      }
      console.log(`\n✅ 08g 退课收尾完成：${sweepDepts.length} 个 dept。`);
    }
  }

  // ========== 订单业务类型(招新/续费)全局回填 05x（05_orders 历史写死 "new" 的修复）==========
  // businessType 依赖该生【全局跨校区】历史，必须在【全部 dept 迁完后】统一跑（per-dept 中途跑会因 dept
  //   先后漏算跨校区历史）。复用新系统续费规则（同 categoryId 历史课时达门槛 rolling≥40 / seasonal≥30），
  //   按 studentId 全局查历史 + 订单创建时点过滤判定。UPDATE-only、幂等。仅正常全迁 apply 执行
  //   （sweep-only 不新增订单、无需重判；dry-run 无本轮数据）。
  if (apply && !sweepOnly) {
    const has05Orders = (d: number) =>
      existsSync(join(IDMAP_DIR, `05_orders.${target}${d === CATALOG_BUILDER_DEPT ? "" : `.d${d}`}.json`));
    const btDepts = allDepts.filter(has05Orders);
    console.log(`\n${"█".repeat(76)}\n  🏷  订单业务类型(招新/续费)全局回填 05x：对 ${btDepts.length} 个已迁 dept（全局历史判定）\n${"█".repeat(76)}`);
    for (const dept of btDepts) {
      const cfg = getCampusConfig(dept);
      const bargs = ["tsx", "scripts/migrate-legacy/05x_backfill_business_type.ts", `--dept=${dept}`, "--apply"];
      if (prod) bargs.push("--prod", "--skip-backup"); // 主链/sweep 首 spawn 已整库快照
      const br = spawnSync("npx", bargs, { stdio: "inherit", encoding: "utf8" });
      if (br.status !== 0) {
        console.error(`\n❌ 05x 业务类型回填失败：dept=${dept}（${cfg.campusName}）（退出码 ${br.status}），中止。`);
        console.error(`   ✅ 安全续跑（幂等、UPDATE-only、不碰其它）：npx tsx scripts/migrate-legacy/05x_backfill_business_type.ts --dept=${dept} --apply${prod ? " --prod" : ""}`);
        printSummary(results);
        process.exit(1);
      }
    }
    console.log(`\n✅ 订单业务类型回填完成：${btDepts.length} 个 dept。`);
  }

  // ========== Layer2：双账户课时池按订单期权威重建（全局后置；05_orders count 修复后必须重建）==========
  // 06m 纯迁旧库 student_class_hour（缺账户/游离钱包/手工修正）→ 账户池与订单期权威背离（学生课时余额偏少）。
  //   重建口径按 student×root×accountType【全局跨校区】聚合（购买=Σ订单期 periodHours，已含 count 修复；
  //   剩余=delta 保留法），故必须在【全部 dept 的 05_orders+06m + sweep 08f consumedHours 回填】全部就绪后跑，
  //   置于主链+sweep+08g+05x 全部之后（与 05x 业务类型回填同款「全局后置」模式）。
  //   复用 patch_rebuild_dual_account_pool（已 dry-run 验证：按订单权威重建 + 弃用游离钱包 + 幂等 + 快照回滚 +
  //   ClassHourLedger>0 守卫——重迁后 ledger=0 自然放行，若有运营扣课会主动中止防脱钩）。
  //   仅正常全迁 apply 执行（sweep-only 不动账户池；dry-run 无本轮数据）。
  if (apply && !sweepOnly) {
    console.log(`\n${"█".repeat(76)}\n  💰 Layer2 双账户课时池按订单期权威重建（全局，patch_rebuild_dual_account_pool）\n${"█".repeat(76)}`);
    const pargs = ["tsx", "scripts/migrate-legacy/patch_rebuild_dual_account_pool.ts", "--apply"];
    if (prod) pargs.push("--prod", "--skip-backup"); // 主链/sweep 首 spawn 已整库快照，复用之
    const pr = spawnSync("npx", pargs, { stdio: "inherit", encoding: "utf8" });
    if (pr.status !== 0) {
      console.error(`\n❌ 双账户课时池重建失败（退出码 ${pr.status}），一键全迁中止。`);
      console.error(`   ✅ 安全续跑（幂等、按订单权威重建、自带快照回滚、不碰其它）：`);
      console.error(`      npx tsx scripts/migrate-legacy/patch_rebuild_dual_account_pool.ts --apply${prod ? " --prod" : ""}`);
      printSummary(results);
      process.exit(1);
    }
    console.log(`\n✅ 双账户课时池重建完成（Layer2 自包含）。`);
  }

  if (sweepOnly) {
    console.log(`\n✅ sweep-only 完成（未跑主迁移链）：借读关系/考勤/期已${apply ? "补齐" : "预览（dry-run 未写库）"}。`);
  } else {
    printSummary(results);
    console.log(`\n✅ 一键全迁完成：${results.filter((r) => r.status === "ok").length}/${depts.length} 校区${apply ? "已写库" : "（dry-run 未落库；借读 sweep 仅 apply 执行）"}。`);
  }
})();

function printSummary(rs: Result[]) {
  console.log(`\n${"█".repeat(76)}\n  全迁汇总  目标库=${target.toUpperCase()}  ${apply ? "APPLY" : "DRY-RUN"}\n${"█".repeat(76)}`);
  for (const r of rs) {
    const icon = r.status === "ok" ? "✅" : "❌";
    const cfg = CAMPUS_CONFIG[r.dept];
    console.log(`   ${icon} dept=${String(r.dept).padEnd(4)} ${(cfg?.campusName ?? "?").padEnd(10)} ${r.status.padEnd(6)} ${(r.ms / 1000).toFixed(1)}s`);
  }
}
