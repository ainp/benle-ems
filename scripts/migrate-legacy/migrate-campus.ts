/**
 * migrate-campus.ts — 校区迁移编排器（P2）
 *
 * 把 10 个写库阶段按 DAG 顺序「一键」串起来：统一 dry-run→apply 门禁、
 * 一次 pg_dump 兜底、阶段间 idmap 自动衔接、对账汇总、断点续跑。
 *
 *   npx tsx scripts/migrate-legacy/migrate-campus.ts --dept=122                  # 全链 dry-run（dev）
 *   npx tsx scripts/migrate-legacy/migrate-campus.ts --dept=122 --apply          # 全链 apply（dev）
 *   npx tsx scripts/migrate-legacy/migrate-campus.ts --dept=122 --prod --apply   # 全链 apply（prod，自动 pg_dump）
 *   npx tsx scripts/migrate-legacy/migrate-campus.ts --dept=122 --apply --from=05_orders  # 断点续跑
 *   npx tsx scripts/migrate-legacy/migrate-campus.ts --dept=122 --list           # 只打印计划，不执行
 *
 *   ⚠️ 06_products（平台级 catalog）默认【绝不】随校区迁移执行——它是 seed 单一真相源，
 *      prod 已 re-id 收敛（461afb8），重跑会破坏目录。新校区默认复用全局目录。
 *      仅极少数「加盟需独立 SKU」场景才显式 --include-products 强制重迁：
 *   npx tsx scripts/migrate-legacy/migrate-campus.ts --dept=NNN --apply --include-products  # 显式重迁 catalog
 *
 * 设计要点：
 *  - 子进程模式：各阶段脚本自包含（自解析 --apply/--prod/--dept、自带对账/RLS 门禁、失败 exit 1），
 *    编排器 spawn `npx tsx <script> --dept=N ...` 并继承 stdio，逐阶段检查退出码，首个失败即停。
 *  - 一次 pg_dump：prod+apply 时只让「首个实际执行的阶段」做整库快照，其余传 --skip-backup。
 *    （pg_dump 是整库，任一阶段的快照都是有效回滚点；--from 续跑也由其首阶段补一次快照。）
 *  - dry-run 链限制：各脚本仅 --apply 才落 idmap。故 dry-run 下「上游 idmap 未落库」的阶段无法跑，
 *    编排器据 DAG 预检 idmap 文件存在性，对这类阶段标记「⏭ 待上游 apply」跳过（而非误报失败）。
 *  - apply 预检：若 --from 跳过了某个尚未落库的上游依赖，启动前直接拒绝（避免 pg_dump 后半途失败）。
 */
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { getCampusConfig, isDirect } from "./campus-config";
import { PLATFORM_PHASES, getPrisma, getLegacyConn, checkSchoolDictReadiness } from "./lib/etl";
import { reviewedAliasFile, countUnreviewedAutoAliases, loadReviewedEntries } from "./lib/reviewed-alias";
import { findRealSchoolNamesForDept } from "./lib/school-noise";

interface PhaseDef {
  id: string;        // 脚本名（不含 .ts），同时是 idmap phase 标识
  desc: string;      // 中文说明
  deps: string[];    // 上游 phase（来自 loadFrom 反推）
  classB?: boolean;  // B 类：校区特定业务数据，需一次性人工准备
  prep?: string;     // B 类准备项说明
}

/** DAG 顺序（已据各脚本 loadFrom 反推；下游严格在上游之后）。 */
const PHASES: PhaseDef[] = [
  { id: "01_org_campus",   desc: "组织/校区（直营挂HQ / 加盟建独立org）", deps: [] },
  { id: "02_users",        desc: "员工用户",               deps: ["01_org_campus"] },
  { id: "03_students",     desc: "学生/家长/线索",          deps: ["01_org_campus"], classB: true,
    prep: "① UI 导入该城市 SchoolDict（唯一权威源，由用户在系统内导入；服务端自动归一化 city，禁脚本/CSV 旁路）② 03b --dept=N 生成别名草稿 → 人工复核成 school_alias_reviewed.d<N>.csv ③ 按 dry-run 实测命中回填 campus-config.minSchoolHits" },
  { id: "04_marketing",    desc: "营销活动/优惠领用",        deps: ["01_org_campus", "03_students", "02_users"] },
  { id: "05_referrals",    desc: "转介绍记录",              deps: ["01_org_campus", "03_students"] },
  { id: "06_products",     desc: "商品/课程/SKU（平台级）",  deps: [], classB: true,
    prep: "旧库产品无 dept 字段=平台全局，06_products 迁全量目录；新校区默认复用（organizationId=null 共享），仅加盟需独立 SKU 时才设 organizationId" },
  // 双账户白名单 seed：普通阶段（非平台级，否则被默认跳过）。无 idmap、幂等，每次校区迁移重 seed 全局白名单。
  { id: "06n_dual_account_whitelist", desc: "双账户白名单 seed（【历史】品类→正规/假期）", deps: ["06_products"] },
  { id: "06c_classrooms",  desc: "教室",                   deps: ["01_org_campus"] },
  { id: "05_orders",       desc: "订单/订单项/期",          deps: ["01_org_campus", "02_users", "03_students", "04_marketing", "06_products"] },
  { id: "06_payments",     desc: "支付/定金",              deps: ["01_org_campus", "03_students", "05_orders"] },
  { id: "06m_class_hours", desc: "课时账户（解学生余额）",    deps: ["01_org_campus", "03_students", "05_orders"] },
  // ===== Phase 8 教务层（班级/排课/考勤 + 订单期↔班级回填）=====
  { id: "08a_classes",                 desc: "班级",            deps: ["01_org_campus", "02_users", "06_products", "06c_classrooms"] },
  { id: "08b_class_students",          desc: "班级学生",        deps: ["08a_classes", "03_students"] },
  { id: "08c_class_teachers",          desc: "班级教师",        deps: ["08a_classes", "02_users"] },
  { id: "08d_schedules",               desc: "排课",            deps: ["08a_classes", "01_org_campus", "02_users", "06c_classrooms"] },
  { id: "08e_attendances",             desc: "考勤",            deps: ["08d_schedules", "03_students", "01_org_campus"] },
  { id: "08f_backfill_period_classid", desc: "回填订单期↔班级", deps: ["08a_classes", "03_students", "06_products", "05_orders"] },
  // 收尾守卫：08b 无条件建在读成员 + 08f 回填 consumedHours 后，按运行时不变量（入班/点名扣课时守卫）
  //   把「在读但所有在班期剩余<扣课时」的脏成员退课(status 1→2)。仅未结课班；不动期 classId/consumedHours。
  //   deps 只列 08a（08b/08f 不写 idmap 无从 idmapExists 校验）；数组顺序已保证排在 08f 之后执行。
  { id: "08g_detach_underfunded_class_students", desc: "欠费在读学员退课（守卫收尾）", deps: ["08a_classes"] },
];

// ========== 参数 ==========
const argv = process.argv.slice(2);
const apply = argv.includes("--apply");
const prod = argv.includes("--prod");
const list = argv.includes("--list");
// 顶层透传：migrate-all 已在更早 dept 做过整库 pg_dump（全程一次快照）→ 本 dept 整体跳过自备份。
// 单独跑 migrate-campus 时不传此 flag，仍由首阶段做一次 pg_dump（行为不变）。
const skipBackupTop = argv.includes("--skip-backup");
// --force-rerun：透传给全部教务层阶段（08a-08f 都有「已上线防误重跑」守卫——08a-08d upsert 覆盖、
// 08e 先删后插、08f reset）。非教务阶段（01-06m）不认此 flag（parseEtlOptions 严格模式会报未识别），故只附加给 08*。
const forceRerun = argv.includes("--force-rerun");
const FORCE_RERUN_PHASES = new Set([
  "08a_classes", "08b_class_students", "08c_class_teachers",
  "08d_schedules", "08e_attendances", "08f_backfill_period_classid",
]);
const target: "dev" | "prod" = prod ? "prod" : "dev";
const deptArg = argv.find((a) => a.startsWith("--dept="));
const deptId = deptArg ? parseInt(deptArg.split("=")[1], 10) : NaN;
const fromArg = argv.find((a) => a.startsWith("--from="));
const fromPhase = fromArg ? fromArg.split("=")[1] : null;
// --skip=<phase,phase>：显式跳过中间阶段（如直营复用全局目录时跳过 06_products，
// 避免对 seed 单一真相源 catalog 做无谓重跑）。被跳过阶段若 idmap 已落库，下游依赖仍可满足。
const skipArg = argv.find((a) => a.startsWith("--skip="));
const skipPhases = new Set(
  skipArg ? skipArg.split("=")[1].split(",").map((s) => s.trim()).filter(Boolean) : []
);
// 平台级 catalog（PLATFORM_PHASES，即 06_products）由 seed 单一真相源拥有，prod 已 re-id
// 收敛（461afb8）。校区迁移默认【绝不】重跑它——这是 fail-safe 默认：即便忘记任何 flag，
// 也不会误把全局目录覆盖。新校区复用全局目录（organizationId=null 共享）。仅极少数
// 「加盟需独立 SKU」场景才显式 --include-products 强制纳入全链。
const includeProducts = argv.includes("--include-products");
const platformSkip = new Set<string>();
if (!includeProducts) for (const p of PHASES) if (PLATFORM_PHASES.has(p.id)) platformSkip.add(p.id);
// 本次实际不执行的阶段 = 显式 --skip ∪ 平台级默认跳过
const effectiveSkip = new Set<string>([...skipPhases, ...platformSkip]);

if (Number.isNaN(deptId)) {
  console.error("❌ 必须指定 --dept=<旧库 dept_id>（如 --dept=122）");
  process.exit(1);
}
// 校验校区已在 config 登记（未登记会 throw，提示先补 campus-config.ts）
const cfg = getCampusConfig(deptId);

if (fromPhase && !PHASES.some((p) => p.id === fromPhase)) {
  console.error(`❌ --from=${fromPhase} 不是合法阶段。可选：${PHASES.map((p) => p.id).join(", ")}`);
  process.exit(1);
}
for (const s of skipPhases) {
  if (!PHASES.some((p) => p.id === s)) {
    console.error(`❌ --skip=${s} 不是合法阶段。可选：${PHASES.map((p) => p.id).join(", ")}`);
    process.exit(1);
  }
}

// ========== idmap 文件存在性（与 etl.ts IdMapStore 命名一致）==========
const IDMAP_DIR = join(process.cwd(), "scripts", "migrate-legacy", "_idmap");
const deptSuffix = deptId === 114 ? "" : `.d${deptId}`;
const idmapExists = (phaseId: string) => {
  // 平台级阶段（06_products）idmap 无 dept 后缀，与 etl.ts loadFrom 保持一致
  const suffix = PLATFORM_PHASES.has(phaseId) ? "" : deptSuffix;
  return existsSync(join(IDMAP_DIR, `${phaseId}.${target}${suffix}.json`));
};

// ========== 执行计划 ==========
const startIdx = fromPhase ? PHASES.findIndex((p) => p.id === fromPhase) : 0;
const toRunAll = PHASES.slice(startIdx);
const toRun = toRunAll.filter((p) => !effectiveSkip.has(p.id)); // 排除 --skip 显式跳过 + 平台级默认跳过
const willRunIds = new Set(toRun.map((p) => p.id)); // 本次会执行的阶段（已去掉 skip）

console.log("═".repeat(72));
console.log(`  校区迁移编排器  dept=${deptId}（${cfg.orgName} / ${isDirect(cfg) ? "直营·HQ" : `加盟·${cfg.orgCode}`}）`);
console.log(`  目标库=${target.toUpperCase()}  模式=${apply ? "🔴 APPLY" : "🟢 DRY-RUN"}` +
  `${fromPhase ? `  断点续跑 from=${fromPhase}` : ""}`);
console.log("═".repeat(72));

// 平台级 catalog 默认跳过提示（fail-safe 默认，最优先打印让用户一眼看到）
if (platformSkip.size) {
  console.log(`\n🔒 平台级 catalog 默认跳过（seed 单一真相源，prod 已 re-id；如确需重迁加 --include-products）：`);
  for (const s of platformSkip) {
    if (!toRunAll.some((p) => p.id === s)) continue; // 不在本次范围内（--from 已越过）则不提
    console.log(
      `     · ${s}：` +
        (idmapExists(s)
          ? "idmap 已落库 → 下游 05_orders 课程/商品映射可满足，安全跳过"
          : "⚠️ idmap 未落库 → 下游 05_orders 将被阻断；如确需先迁 catalog 加 --include-products")
    );
  }
}
// --skip 显式跳过提示 + 下游依赖安全性自检
if (skipPhases.size) {
  console.log(`\n⏭  显式跳过阶段（--skip）：${[...skipPhases].join(", ")}`);
  for (const s of skipPhases) {
    if (!toRunAll.some((p) => p.id === s)) continue; // 不在本次范围内的跳过无意义，忽略
    console.log(
      `     · ${s}：` +
        (idmapExists(s)
          ? "idmap 已落库 → 下游依赖仍可满足，安全跳过"
          : "⚠️ idmap 未落库 → 若有下游阶段依赖它，将在预检被阻断")
    );
  }
}

// B 类准备项提醒（非 114 即新校区，强提醒）
if (deptId !== 114) {
  const bClass = toRun.filter((p) => p.classB);
  if (bClass.length) {
    console.log(`\n⚠️  B 类业务数据准备项（每新校区一次性人工准备，工具无法自动生成）：`);
    for (const p of bClass) console.log(`   · ${p.id}：${p.prep}`);
    console.log(``);
  }
}

// ========== 预检：每阶段依赖是否就绪 ==========
type PlanRow = { p: PhaseDef; action: "run" | "skip-dryrun" | "blocked"; reason?: string };
const plan: PlanRow[] = [];
const satisfiedAfterApply = new Set<string>(); // apply 模式下：已落库 ∪ 本次更早阶段
for (const id of PHASES.map((x) => x.id)) if (idmapExists(id)) satisfiedAfterApply.add(id);

for (const p of toRun) {
  if (apply) {
    // apply：依赖必须「已落库」或「本次更早阶段会产出」
    const missing = p.deps.filter((d) => !satisfiedAfterApply.has(d) && !willRunIds.has(d));
    if (missing.length) {
      const platformMissing = missing.filter((d) => platformSkip.has(d));
      const hint = platformMissing.length
        ? `（含平台级 ${platformMissing.join(",")} 默认跳过且 idmap 未落库 → 加 --include-products 先迁 catalog）`
        : `（--from 跳过了未落库的上游）`;
      plan.push({ p, action: "blocked", reason: `依赖未就绪：${missing.join(", ")}${hint}` });
    } else {
      plan.push({ p, action: "run" });
      satisfiedAfterApply.add(p.id); // 本阶段 apply 后将产出 idmap，供下游
    }
  } else {
    // dry-run：不落 idmap，依赖必须「已在磁盘」
    const missing = p.deps.filter((d) => !idmapExists(d));
    if (missing.length) {
      plan.push({ p, action: "skip-dryrun", reason: `上游 idmap 未落库：${missing.join(", ")}` });
    } else {
      plan.push({ p, action: "run" });
    }
  }
}

// 打印计划
console.log(`📋 执行计划（共 ${toRun.length} 阶段）：`);
for (const { p, action, reason } of plan) {
  const mark = action === "run" ? "▶ 执行" : action === "skip-dryrun" ? "⏭ 跳过（待上游 apply）" : "⛔ 阻断";
  console.log(`   ${mark}  ${p.id.padEnd(16)} ${p.desc}${reason ? `  — ${reason}` : ""}`);
}

// apply 模式下若有 blocked，拒绝启动（避免 pg_dump 后半途失败）
const blocked = plan.filter((r) => r.action === "blocked");
if (blocked.length) {
  console.error(`\n❌ ${blocked.length} 个阶段依赖未就绪，已拒绝启动。请去掉 --from 或先 apply 缺失的上游阶段。`);
  process.exit(1);
}

// ========== prod 前置守卫预检（在 spawn 任何阶段 / --list 预览之前）==========
// 编排器跨阶段非原子：逐阶段 apply 会先 commit 01/02 再到 03。若把「可静态预检的 prod 配置前提」
// 留给下游脚本运行时才 throw，会导致前置阶段已写入 prod、链断在中途的【跨阶段半迁移态】。
// 故：本次会执行的阶段中，凡 prod 硬前提不满足者，在写入任何东西之前整体拒绝。
// 置于 --list 之前：--list --prod --apply 即可【预览】prod 就绪性，不必真跑才发现前提缺失。
// 前提项（与 03_students 阶段内守卫同义）：
//   ① minSchoolHits 已标定（>0，学校命中退化门禁，lessons #224）
//   ② 人工复核别名表存在（缺则 03_students readFileSync 时 ENOENT，但那时 01/02 已写 prod → 半迁移）
//   ③ 复核表无未复核机器 auto 映射（note=auto:*，lessons #229）
//   ④ 目标库 SchoolDict 就绪：city 字典非空且 reviewed 映射全部命中（见下方 async 块，需查目标库）。
//     字典唯一源=用户 UI 导入；忘记导入/导错城市 → 03_students 第3阶段才 throw，而 01/02 已写库（同②类半迁移）。
//   ⑤ noiseOnly 校区（跳过①命中门禁）双不变量前置自证：ⓐ reviewed 必空（文件静态，同步）ⓑ 旧库源头全噪声（查旧库，异步）。
//     缺则 03_students 阶段内才抛①②，而 01/02 已写 prod → 半迁移。
//   ①②③⑤ⓐ 纯文件静态检查（同步，下方先跑）；④⑤ⓑ 需查目标库/旧库（异步，spawn 前的 IIFE 内跑）。
if (apply && prod) {
  const prodGuardErrors: string[] = [];
  if (willRunIds.has("03_students")) {
    if (cfg.minSchoolHits <= 0 && !cfg.noiseOnly) {
      prodGuardErrors.push(
        `03_students：campus-config.minSchoolHits=${cfg.minSchoolHits}（学校命中退化门禁未标定）` +
        ` → 先 dev 跑出实际命中、按「命中 × ~0.9」回填后再 prod`
      );
    }
    const reviewedFile = reviewedAliasFile(deptId);
    const fname = reviewedFile.split("/").pop();
    if (!existsSync(reviewedFile)) {
      // 缺失守卫：03_students 用 readFileSync 读复核表，文件缺失会在【阶段内】抛 ENOENT，
      //   但那时 01/02 已 commit prod → 跨阶段半迁移态。故 spawn 前预检存在性，缺失即整体拒绝。
      prodGuardErrors.push(
        `03_students：缺少人工复核别名表 ${fname}` +
        ` → 先 03b_build_school_alias --dept=${deptId} 生成草稿、人工复核成该文件再 prod`
      );
    } else {
      const autoCount = countUnreviewedAutoAliases(reviewedFile);
      if (autoCount > 0) {
        prodGuardErrors.push(
          `03_students：${fname} 含 ${autoCount} 条未复核机器 auto 映射（note=auto:*）` +
          ` → 逐条人工核对后改 note 去 auto: 前缀或移除再 prod（lessons #229）`
        );
      }
      // noiseOnly 不变量①（前置 hoist）：全噪声校区 reviewed 必空。非空 → 03_students 会在 stage 内抛 ① → 01/02 已写 prod 半迁移，故此处前置拒绝。
      if (cfg.noiseOnly) {
        const reviewedN = loadReviewedEntries(reviewedFile).length;
        if (reviewedN > 0) {
          prodGuardErrors.push(
            `03_students：${fname} 标了 noiseOnly=true 但 reviewed 非空（${reviewedN} 条映射）` +
            ` → 全噪声校区 reviewed 应为空（仅 QS/ZW 进 discard）；核对 campus-config.noiseOnly 或复核文件`
          );
        }
      }
    }
  }
  if (prodGuardErrors.length) {
    console.error(`\n❌ prod 前置守卫未通过，已拒绝启动（未写入任何阶段，避免跨阶段半迁移态）：`);
    for (const e of prodGuardErrors) console.error(`   · ${e}`);
    process.exit(1);
  }
}

// ========== prod SchoolDict 就绪检查（④，异步：需查目标库）+ 逐阶段 spawn ==========
// dict 就绪检查必须查目标库 → 放 async IIFE。置于 spawn 任何阶段【之前】、--list 退出之前：
//   与 ①②③ 同样在写库前整体拒绝，且 --list --prod --apply 设了 PROD_DIRECT_URL 即可预览 dict 就绪性。
const SCRIPT_DIR = "scripts/migrate-legacy";
type Result = { id: string; status: "ok" | "fail" | "skipped"; ms: number };

(async () => {
  if (apply && prod && willRunIds.has("03_students")) {
    if (list && !process.env.PROD_DIRECT_URL) {
      // --list 预览且未开隧道：dict 就绪需连 prod，无 URL 则跳过（实际 apply 时仍强制校验）
      console.log(`\nℹ️  --list 预览：未设 PROD_DIRECT_URL，跳过 SchoolDict 就绪检查（实际 --prod --apply 时强制校验字典已 UI 导入）`);
    } else {
      // getPrisma 无 PROD_DIRECT_URL 会抛清晰错误（隧道未开）；实际 apply 本就需隧道，提前在写库前暴露
      const prisma = getPrisma({ apply, target: "prod", phase: "preflight", deptId, skipBackup: true });
      try {
        const { reviewedCount, dictCount, missing } = await checkSchoolDictReadiness(prisma, cfg.city, deptId);
        if (dictCount === 0 || missing.length > 0) {
          console.error(`\n❌ prod 前置守卫未通过：SchoolDict 未就绪（city=${cfg.city}），已拒绝启动（未写入任何阶段，避免跨阶段半迁移态）：`);
          if (dictCount === 0) {
            console.error(`   · 目标库 city=「${cfg.city}」SchoolDict 为 0 条 → 字典尚未导入。请先在【系统设置→学校字典】UI 导入该城市字典（唯一权威源）再 prod。`);
          } else {
            console.error(`   · reviewed 别名表 ${missing.length}/${reviewedCount} 条映射在 prod SchoolDict（city=${cfg.city}，共 ${dictCount} 条）找不到 → 字典缺失 / 城市导错 / 规范名不一致。`);
            console.error(`     前 ${Math.min(10, missing.length)} 条（dirty → name(level)）：`);
            for (const e of missing.slice(0, 10)) console.error(`       ${e.dirty} → ${e.name}(${e.level})`);
          }
          await prisma.$disconnect();
          process.exit(1);
        }
        console.log(`\n✅ prod SchoolDict 就绪：city=${cfg.city} 共 ${dictCount} 条字典，reviewed ${reviewedCount} 条映射全部命中。`);
      } finally {
        await prisma.$disconnect();
      }
    }

    // noiseOnly prod 前置自证（⑤）：写任何阶段【前】查旧库证明「全噪声」。
    //   03_students 事务内不变量②是 dev 兜底，但其触发时 01/02 已 commit prod → 半迁移；故 prod 必须在此前置拒绝。
    if (cfg.noiseOnly) {
      const legacy = await getLegacyConn();
      try {
        const realNames = await findRealSchoolNamesForDept(legacy, deptId);
        if (realNames.length > 0) {
          console.error(`\n❌ prod 前置守卫未通过：dept=${deptId}（${cfg.campusName}）标了 noiseOnly=true 但旧库源头检出 ${realNames.length} 个真实校名，已拒绝启动（未写入任何阶段，避免跨阶段半迁移态）：`);
          console.error(`   · 前 10 个：${realNames.slice(0, 10).join(" / ")}`);
          console.error(`   · 去掉 campus-config.noiseOnly，按常规 03b 复核 + dev 命中×0.9 标定 minSchoolHits 后再 prod。`);
          process.exit(1);
        }
        console.log(`\n✅ noiseOnly 自证通过：dept=${deptId} 旧库全部学校名均为噪声占位（0 真实校名），跳过命中门禁安全。`);
      } finally {
        await legacy.end();
      }
    }
  }

  if (list) {
    console.log(`\n（--list 仅打印计划，未执行）`);
    process.exit(0);
  }

  // ========== 逐阶段 spawn ==========
  const results: Result[] = [];
  // prod+apply：首个执行阶段做整库快照，其余 --skip-backup。
  // skipBackupTop（migrate-all 全程一次 dump）→ firstApplyRun 从 false 起步，连首阶段也透传 --skip-backup。
  let firstApplyRun = !skipBackupTop;

  const runnable = plan.filter((r) => r.action === "run").map((r) => r.p);
  const skipped = plan.filter((r) => r.action === "skip-dryrun").map((r) => r.p);
  for (const p of skipped) results.push({ id: p.id, status: "skipped", ms: 0 });

  for (const p of runnable) {
    const args = ["tsx", `${SCRIPT_DIR}/${p.id}.ts`, `--dept=${deptId}`];
    if (apply) args.push("--apply");
    if (prod) args.push("--prod");
    if (forceRerun && FORCE_RERUN_PHASES.has(p.id)) args.push("--force-rerun");
    // prod+apply：首阶段统一备份，其余跳过（pg_dump 整库，一次足够）
    if (prod && apply) {
      if (firstApplyRun) firstApplyRun = false;
      else args.push("--skip-backup");
    }

    console.log(`\n${"━".repeat(72)}\n▶▶ 阶段 ${p.id}  ${p.desc}\n${"━".repeat(72)}`);
    const t0 = Date.now();
    const r = spawnSync("npx", args, { stdio: "inherit", encoding: "utf8" });
    const ms = Date.now() - t0;

    if (r.status !== 0) {
      results.push({ id: p.id, status: "fail", ms });
      console.error(`\n❌ 阶段 ${p.id} 失败（退出码 ${r.status}），编排中止。`);
      console.error(`   修复后可断点续跑：--from=${p.id}${apply ? " --apply" : ""}${prod ? " --prod" : ""}`);
      printSummary(results);
      process.exit(1);
    }
    results.push({ id: p.id, status: "ok", ms });
  }

  printSummary(results);
  console.log(`\n✅ 编排完成：${results.filter((r) => r.status === "ok").length} 阶段执行` +
    `${skipped.length ? ` / ${skipped.length} 待上游 apply` : ""}。` +
    `${apply ? "" : "（dry-run 未落库；fresh 校区下游需 --apply 逐阶段衔接）"}`);
})();

function printSummary(rs: Result[]) {
  console.log(`\n${"═".repeat(72)}\n  迁移汇总  dept=${deptId}  ${target.toUpperCase()}  ${apply ? "APPLY" : "DRY-RUN"}\n${"═".repeat(72)}`);
  for (const r of rs) {
    const icon = r.status === "ok" ? "✅" : r.status === "fail" ? "❌" : "⏭";
    const t = r.ms ? `${(r.ms / 1000).toFixed(1)}s` : "—";
    console.log(`   ${icon} ${r.id.padEnd(16)} ${r.status.padEnd(8)} ${t}`);
  }
}
