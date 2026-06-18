/**
 * ETL 迁移框架（Phase 0 地基）
 *
 * 提供所有迁移脚本共用的：
 *  - dry-run 默认 / --apply 才写库（§4.2）
 *  - 目标库 dev/prod 切换（prod 走 SSH 隧道，§4.7）
 *  - ID 映射持久化 _idmap/<phase>.json（断点续跑 + 幂等，§4.5）
 *  - 写 prod 前强制 pg_dump 备份门禁（§4.1）
 *  - RLS 绕过写入后可见性校验（§4.3）
 *  - 单事务原子写入（§4.2）
 *
 * 用法约定：
 *   npx tsx scripts/migrate-legacy/01_org_campus.ts              # dry-run + dev（默认）
 *   npx tsx scripts/migrate-legacy/01_org_campus.ts --apply      # 写 dev
 *   npx tsx scripts/migrate-legacy/01_org_campus.ts --prod --apply  # 写 prod（需先开隧道 + 设 PROD_DIRECT_URL）
 */
import "dotenv/config";
import { config } from "dotenv";
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { PrismaClient, Prisma } from "@prisma/client";
import mysql from "mysql2/promise";
import { reviewedAliasFile, loadReviewedEntries, reviewedMissingInDict, type ReviewedEntry } from "./reviewed-alias";

config({ path: ".env.development.local" });

const ROOT = join(process.cwd(), "scripts", "migrate-legacy");
const IDMAP_DIR = join(ROOT, "_idmap");

// ========== 命令行参数 ==========

export interface EtlOptions {
  apply: boolean; // true=真写库；false=dry-run 只打印
  target: "dev" | "prod"; // 目标库
  phase: string; // 阶段标识（用于 idmap 文件名 + 备份标记）
  deptId: number; // 迁移目标校区（旧库 system_dept.id）；默认 114（斗门珠峰，向后兼容）
  skipBackup: boolean; // true=跳过本阶段 pg_dump（编排器已统一备份时用，见 migrate-campus.ts）
  values: Record<string, string>; // 已解析的带值 flag（如 {"--limit":"50"}）；单一真相源，脚本勿再手搓 process.argv
}

/** 带值 flag 声明：字符串=任意非空值；对象可声明 numeric（值类型校验也在 parseEtlOptions 内完成，早于副作用）。 */
export type ValueFlagSpec = string | { name: string; numeric?: boolean };

/** 脚本自有的额外参数声明（仅 05_orders 等少数脚本用），供 parseEtlOptions 在严格遍历时放行。 */
export interface ParseExtra {
  /** 带值 flag（如 --limit 50 / --limit=50 两形态均可），其值 token 不被当作裸位置参数拒绝 */
  valueFlags?: ValueFlagSpec[];
  /** 无值布尔 flag */
  boolFlags?: string[];
}

export function parseEtlOptions(phase: string, extra: ParseExtra = {}): EtlOptions {
  const argv = process.argv.slice(2);
  const baseBool = new Set(["--apply", "--prod", "--skip-backup", ...(extra.boolFlags ?? [])]);
  // 带值 flag 归一为 spec（支持声明 numeric，使「值类型校验」也在本函数内完成 → 早于 banner/ensureProdBackup 副作用）。
  const valueSpecs = (extra.valueFlags ?? []).map((f) => (typeof f === "string" ? { name: f } : f));
  const valueNames = valueSpecs.map((s) => s.name);

  // 严格遍历 argv：拒绝裸位置参数 / 未识别 flag / 空格式 --dept。
  // 杜绝「静默跑错校区/错环境」——例 `--dept 116`（空格）会让 116 变裸位置参数被吞、dept 回落默认 114；
  // `02_users 116` 漏写 --dept= 同理。缺省 114 仅迁移模板向后兼容，独立写库脚本另加「必须显式 --dept」门禁。
  const deptArgs: string[] = [];
  const values: Record<string, string> = {}; // 带值 flag 解析结果，单一真相源（脚本勿再手搓 process.argv）
  const setValue = (flag: string, v: string) => {
    if (flag in values) throw new Error(`${flag} 指定了多个（只允许一个）`);
    const spec = valueSpecs.find((s) => s.name === flag)!;
    if (spec.numeric && !/^\d+$/.test(v)) throw new Error(`${flag} 需为纯数字（收到「${v}」）`);
    values[flag] = v;
  };
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (baseBool.has(tok)) continue;
    if (tok === "--dept")
      throw new Error(`--dept 需用等号形态 --dept=<N>（不是「--dept ${argv[i + 1] ?? ""}」），否则值会被当裸位置参数吞掉、静默回落默认校区`);
    if (tok.startsWith("--dept=")) { deptArgs.push(tok); continue; }
    if (valueNames.includes(tok)) {
      // 空格形态：其值是下一 token。但**只在下一 token 确实是值（非 flag）时才跳过**——
      // 否则 `--limit --dept=116`（漏写 --limit 值）会无脑吞掉紧跟的 --dept=116 → dept 静默回落 114。
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--"))
        throw new Error(`${tok} 缺少值（用「${tok} <值>」或「${tok}=<值>」）；其后不能直接接另一个 flag，否则会被当作值吞掉`);
      setValue(tok, next);
      i++;
      continue;
    }
    const vf = valueNames.find((f) => tok.startsWith(f + "=")); // 等号形态
    if (vf) {
      const v = tok.slice(vf.length + 1);
      if (v === "") throw new Error(`${vf} 缺少值（「${vf}=<值>」等号后不能为空）`);
      setValue(vf, v);
      continue;
    }
    const allow = ["--apply", "--prod", "--skip-backup", "--dept=<N>", ...valueNames.map((f) => `${f}=<v>`), ...(extra.boolFlags ?? [])];
    throw new Error(`未识别参数：「${tok}」。可用：${allow.join(" ")}`);
  }

  const apply = argv.includes("--apply");
  const target: "dev" | "prod" = argv.includes("--prod") ? "prod" : "dev";
  // --dept 严格解析：拒绝畸形值（parseInt 对 "116x" 会截断成 116 静默放行）与重复指定。
  if (deptArgs.length > 1) throw new Error(`--dept 指定了多个：${deptArgs.join(" ")}（只允许一个）`);
  let deptId = 114;
  if (deptArgs.length === 1) {
    const raw = deptArgs[0].slice("--dept=".length);
    if (!/^\d+$/.test(raw)) throw new Error(`--dept 参数非法：「${deptArgs[0]}」需为纯数字 dept（如 --dept=116）`);
    deptId = parseInt(raw, 10);
  }
  const skipBackup = argv.includes("--skip-backup");
  return { apply, target, phase, deptId, skipBackup, values };
}

export function banner(opts: EtlOptions) {
  const mode = opts.apply ? "🔴 APPLY（真写库）" : "🟢 DRY-RUN（只打印，不写库）";
  console.log("═".repeat(64));
  console.log(`  Phase: ${opts.phase}   校区 dept=${opts.deptId}   目标库: ${opts.target.toUpperCase()}   模式: ${mode}`);
  console.log("═".repeat(64));
}

// ========== Prisma 连接（按目标库切换）==========

export function getPrisma(opts: EtlOptions): PrismaClient {
  let url: string | undefined;
  if (opts.target === "prod") {
    // prod：本地经 SSH 隧道连 prod PG。隧道 URL 从 PROD_DIRECT_URL 读（不落 git/history）
    url = process.env.PROD_DIRECT_URL;
    if (!url) {
      throw new Error(
        "缺少 PROD_DIRECT_URL。请先开隧道：\n" +
          "  ssh -N -L 15432:127.0.0.1:21432 deploy@ems.ben-le.cn\n" +
          "再用解密的 prod superuser 凭证导出（勿写 shell history，用 read -s）：\n" +
          "  export PROD_DIRECT_URL='postgresql://<user>:<pwd>@127.0.0.1:15432/<db>?schema=public'"
      );
    }
  } else {
    // dev：用 superuser DIRECT_URL（绕 RLS，确保迁移可写所有表）
    url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
    if (!url) throw new Error("缺少 DIRECT_URL/DATABASE_URL（.env.development.local）");
  }
  return new PrismaClient({ datasourceUrl: url });
}

// ========== SchoolDict 就绪检查（编排层写库前调用，与 03_students 阶段内校验同一真相源）==========

/**
 * 校验目标库 city 的 SchoolDict 是否就绪、且 reviewed 别名表每条映射都能命中。
 *
 * 为什么提前到编排层：03_students 阶段内本就有「reviewed 映射须全部命中 SchoolDict」校验
 *   （否则规范名被静默吞成 null），但它在第 3 阶段才跑——此时 01/02 已 commit 目标库。
 *   若字典未 UI 导入（dictCount=0）或导错城市，会留下【跨阶段半迁移态】。
 *   故抽出供 migrate-campus/migrate-all 在 spawn 任何阶段【之前】调用，写库前即拒绝。
 *
 * 唯一字典源 = 用户在系统设置 UI 导入（服务端归一化 city），迁移/seed 不灌字典；本检查即该前提的守卫。
 * 返回 { reviewedCount, dictCount, missing }，由调用方按 dictCount===0 / missing.length 决定拒绝文案。
 */
export async function checkSchoolDictReadiness(
  prisma: PrismaClient,
  city: string,
  deptId: number,
): Promise<{ reviewedCount: number; dictCount: number; missing: ReviewedEntry[] }> {
  const entries = loadReviewedEntries(reviewedAliasFile(deptId));
  const dicts = await prisma.schoolDict.findMany({ where: { city }, select: { name: true, level: true } });
  const dictKeys = new Set(dicts.map((d) => `${d.name}|${d.level}`));
  return { reviewedCount: entries.length, dictCount: dicts.length, missing: reviewedMissingInDict(entries, dictKeys) };
}

// ========== 旧库连接（只读阿里云 RDS）==========

export async function getLegacyConn() {
  return mysql.createConnection({
    host: process.env.LEGACY_DB_HOST,
    port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
    user: process.env.LEGACY_DB_USER,
    password: process.env.LEGACY_DB_PASSWORD,
    database: process.env.LEGACY_DB_NAME,
    charset: "utf8mb4",
    connectTimeout: 15000,
  });
}

// ========== ID 映射持久化（_idmap/<phase>.json）==========

type IdMapData = Record<string, Record<string, string>>; // { table: { oldId: newId } }

/**
 * 平台级阶段：idmap 全平台单份、无 dept 后缀（产品目录 organizationId=null 全平台共享）。
 * 下游 loadFrom 这些阶段时强制无后缀，避免按校区后缀找不到（各校区共用同一套 spu/sku 映射）。
 * 编排器 migrate-campus.ts 的 idmapExists 预检亦复用此集合，保持一致。
 */
// ⚠️ PLATFORM_PHASES 成员被 migrate-campus【默认跳过】（catalog 归 seed 单一真相源，prod 不重迁）。
// 06n_dual_account_whitelist 不可入此集 —— 它必须在每次校区迁移都执行以 seed 全局白名单，
// 入集会导致默认不跑 → 双账户对迁移数据静默不激活（Codex stop-review 抓出）。06n 作普通阶段、无 idmap、幂等。
export const PLATFORM_PHASES = new Set<string>(["06_products"]);

export class IdMapStore {
  private data: IdMapData = {};
  // target 隔离：dev/prod 的新 id 不同，必须分文件，否则跨环境串库
  // dept 隔离：多校区迁移各自独立 idmap，否则 114/122 互相覆盖。
  //   dept=114（珠峰，首迁模板）无后缀 → 向后兼容现有 idmap + 53 个 verify 脚本；
  //   其它校区加 .d<dept> 后缀。
  constructor(private phase: string, private target: "dev" | "prod", private deptId: number = 114) {}

  /** dept 后缀：114 空（兼容旧文件名），其它 .d<dept> */
  private deptSuffix(): string {
    return this.deptId === 114 ? "" : `.d${this.deptId}`;
  }

  private file() {
    return join(IDMAP_DIR, `${this.phase}.${this.target}${this.deptSuffix()}.json`);
  }

  load(): this {
    if (existsSync(this.file())) {
      this.data = JSON.parse(readFileSync(this.file(), "utf8"));
    }
    return this;
  }

  save() {
    if (!existsSync(IDMAP_DIR)) mkdirSync(IDMAP_DIR, { recursive: true });
    writeFileSync(this.file(), JSON.stringify(this.data, null, 2), "utf8");
  }

  /** 读取其它 phase 的 idmap（跨阶段引用，如订单引用 campus）——同 target + 同 dept */
  loadFrom(otherPhase: string): IdMapData {
    // 平台级上游（如 06_products 全局产品）无 dept 后缀；其余按本阶段 dept 后缀
    const suffix = PLATFORM_PHASES.has(otherPhase) ? "" : this.deptSuffix();
    const f = join(IDMAP_DIR, `${otherPhase}.${this.target}${suffix}.json`);
    return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {};
  }

  set(table: string, oldId: string | number, newId: string) {
    (this.data[table] ??= {})[String(oldId)] = newId;
  }
  get(table: string, oldId: string | number): string | undefined {
    return this.data[table]?.[String(oldId)];
  }
  require(table: string, oldId: string | number): string {
    const v = this.get(table, oldId);
    if (!v) throw new Error(`[idmap] 未找到 ${table} 旧ID=${oldId}（请先跑前置 phase）`);
    return v;
  }
  all(table: string): Record<string, string> {
    return this.data[table] ?? {};
  }
  /** 删除某条映射（清除历史污染，如 pre-guard 运行误把种子/系统账号写入 idmap）。返回是否删过。 */
  delete(table: string, oldId: string | number): boolean {
    const t = this.data[table];
    if (t && Object.prototype.hasOwnProperty.call(t, String(oldId))) { delete t[String(oldId)]; return true; }
    return false;
  }

  /** idmap 文件相对路径（日志展示用，含 dept 后缀，避免多校区迁移日志误导真实落盘位置） */
  fileName(): string {
    return `_idmap/${this.phase}.${this.target}${this.deptSuffix()}.json`;
  }

  /**
   * 通用：合并 _idmap 下某 phase 同 target 全部 dept 文件的某张映射表。
   * 跨 dept 去重；同 legacyId 多 newId 冲突取字典序首个并告警（可复现）。
   * loadGlobalStudentMap / loadGlobalUserMap 共用此实现（lessons #286：per-dept idmap 的跨 dept 引用必须全局兜底）。
   */
  private loadGlobalMap(phase: string, table: string, label: string): Record<string, string> {
    if (!existsSync(IDMAP_DIR)) return {};
    const re = new RegExp(`^${phase}\\.${this.target}(\\.d\\d+)?\\.json$`);
    const files = readdirSync(IDMAP_DIR).filter((n) => re.test(n)).sort();
    const merged: Record<string, string> = {};
    let conflicts = 0;
    for (const f of files) {
      const data = JSON.parse(readFileSync(join(IDMAP_DIR, f), "utf8")) as IdMapData;
      for (const [legacyId, newId] of Object.entries(data[table] ?? {})) {
        if (merged[legacyId] !== undefined && merged[legacyId] !== newId) { conflicts++; continue; }
        merged[legacyId] = newId;
      }
    }
    if (conflicts > 0)
      console.warn(`⚠️ 全局${label}映射 ${conflicts} 条 legacyId 跨 dept 出现多 newId（已取字典序首个，请复核冲突来源）`);
    return merged;
  }

  /**
   * 跨 dept 全局学生映射：合并 _idmap 下所有 03_students.<target>[.d<dept>].json 的 student 表。
   *
   * 用途：教务层（08b/08e/08f）+ 05_orders 解析「跨校区借读/跨校区下单」学生——业务在 dept A、学生学籍挂他 dept B，
   * 本校区 03 idmap 无该生映射，但他已在所属 dept B 迁入 Student（有新 id）。借读关系/考勤/订单应连到
   * B 已建的那个 Student（学生不在 A 重建，仅复用）。
   *
   * 量化（07k 探查）证明借读生恰好关联 1 个其它 dept → 全局 newId 唯一、无冲突；仍对潜在冲突告警并取
   * 字典序首个保证可复现。仅作「本校区 03 idmap 未命中」时的兜底，不改变本校区命中学生的解析。
   */
  loadGlobalStudentMap(): Record<string, string> {
    return this.loadGlobalMap("03_students", "student", "学生");
  }

  /**
   * 跨 dept 全局用户映射：合并所有 02_users.<target>[.d<dept>].json 的 user 表。
   * 用途：04_marketing/05_orders 解析「跨 dept 引用的员工」——lead 销售/订单 seller 主校区在他 dept，
   * 本 dept 02 idmap 无该员工，但他已在所属 dept 迁入 User。仅作本 dept idmap 未命中时的兜底
   * （与 loadGlobalStudentMap 同源，lessons #286）；02_users --orphans-only 也用它判断「全局是否已迁」。
   */
  loadGlobalUserMap(): Record<string, string> {
    return this.loadGlobalMap("02_users", "user", "用户");
  }
}

// ========== 写 prod 前强制 pg_dump 备份门禁（§4.1）==========

const VPS = {
  host: process.env.VPS_HOST || "ems.ben-le.cn",
  user: process.env.VPS_USER || "deploy",
  port: process.env.VPS_PORT || "22",
};

/**
 * apply + prod 时强制：检查 VPS 上当日是否已有本 phase 的 pg_dump 快照，无则触发一次。
 * 在 VPS 上 docker exec pg_dump（落 VPS 本地 /opt/ems/backups，免传输）。
 */
/**
 * 种子/系统账号保护名单：seed-prod.cjs 创建的系统账号（admin=超级管理员），密码/身份由 seed 维护。
 * 迁移绝不触碰：旧库同名用户一律保护跳过（不迁移/不写字段/不建关联/不进 idmap），且清除历史 idmap 污染。
 * 单一来源，被 02_users / repair-* 等共用。⚠ seed 未来新增系统账号需同步补入。
 */
export const SEED_PROTECTED_USERNAMES = new Set(["admin"]);

/**
 * 已上线防误重跑守卫（Phase 8 教务层 08a-08f 共用，lessons #266）。
 *
 * 教务层各阶段为支持断点续跑/改代码重迁做了幂等：08a-08d upsert-by-自然键会 **update 覆盖** 已迁行的字段，
 * 08e 先删后插、08f reset 后重算。这些在「首次迁移、目标无运营数据」时安全——但校区**上线后**，
 * 运营数据进来（改班级名/状态/时间、调整学员/教师、新点的名、选班/改班/消耗），此时误重跑（如手滑
 * `migrate-campus --from=08a` 重扫全 08 链）会把这些运营变更覆盖/删除，且 **08a-08d 在 08e/08f 之前就先动手**。
 *
 * 故每个教务阶段在写任何库（含 runInTx）**之前**调用本守卫：apply 模式下若目标已有本阶段数据且未显式
 * `--force-rerun`，立即抛错中止（链在 08a 即 fail-fast，零写入）。首次迁移初始为 0、不触发，全链一把过零摩擦。
 *
 * @param existingCount 目标库本校区本阶段已有的数据条数（08a 班级数 / 08b 班级学生 / … / 08f 已回填期）
 * @param noun 中文量词短语（如「个班级」「条考勤」），用于报错文案
 * @param risk 重跑会造成的破坏（如「用旧库值覆盖已迁班级字段，回退上线后的改名/改时间/换教师」）
 */
export function assertNotLiveRerun(opts: EtlOptions, existingCount: number, noun: string, risk: string) {
  if (!opts.apply) return;                                  // dry-run 不落库（08a-08d 在 runInTx 内回滚），无需守卫
  if (existingCount === 0) return;                          // 首次迁移：本阶段尚无数据
  if (process.argv.includes("--force-rerun")) return;       // 操作者显式承认要覆盖/丢弃现有数据
  throw new Error(
    `🛑 拒绝破坏性重跑：本校区已有 ${existingCount} ${noun}。重跑会${risk}。\n` +
    `   · 首次迁移不会触发此守卫（初始为 0）；触发说明该校区已迁入/已上线，重跑将覆盖/删除上线后的运营数据。\n` +
    `   · 确需重迁并丢弃现有数据（含运营变更），请显式加 --force-rerun（编排器 migrate-campus/migrate-all 同名透传给全部 08 阶段）。`
  );
}

export function ensureProdBackup(opts: EtlOptions) {
  if (!(opts.apply && opts.target === "prod")) return; // 仅 prod+apply 强制
  if (opts.skipBackup) {
    console.log(`\n🛡  [备份门禁] 跳过：编排器已统一 pg_dump（--skip-backup）`);
    return;
  }
  const day = new Date().toISOString().slice(0, 10);
  const remoteDir = "/opt/ems/backups";
  const tag = `premig_${opts.phase}_d${opts.deptId}_${day}`;
  console.log(`\n🛡  [备份门禁] 检查/创建 prod 整库快照 ${tag} ...`);
  const script = `set -e
mkdir -p ${remoteDir}
cd /opt/ems && set -a && . .env.production.local && set +a
if ls ${remoteDir}/${tag}*.sql.gz >/dev/null 2>&1; then
  echo "已存在当日快照，跳过"; exit 0
fi
docker exec -e PGPASSWORD="$POSTGRES_PASSWORD" postgres-claude \
  pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner | gzip > ${remoteDir}/${tag}_$(date +%H%M%S).sql.gz
echo "✅ 快照已生成"
ls -lh ${remoteDir}/${tag}*.sql.gz`;
  const out = execFileSync(
    "ssh",
    ["-p", VPS.port, `${VPS.user}@${VPS.host}`, script],
    { encoding: "utf8" }
  );
  console.log(out.trim());
}

// ========== RLS 可见性校验（§4.3）==========

export interface VisibilityProbe {
  actual: number;
  expected: number;
  label: string;
}

/**
 * 在【已有事务内】切到 ems_app 视角 + 设 org 上下文，断言 runtime 可见行数 == 期望。
 * 因迁移用 superuser 绕 RLS，orgId/campusId 填错也不报错 → 必须在 commit 前内联校验：
 * 校验失败 throw → 整个事务回滚（apply 时写错的脏数据当场撤销，不会落 prod）。
 *
 * ⚠️⚠️ 只对【真正受 RLS 约束的业务表】有效（Phase 3+ 学生/订单/课时等 11 张表）。
 *    organizations / campuses 是租户根/骨架表，**不受 RLS**（错误 org 上下文也可见）→
 *    对它们调用本函数是空校验，挡不住写错。骨架表请改用「唯一性 + 归属」断言（见 01_org_campus.ts）。
 *
 * ⚠️ 必须放在事务 fn 的【最后一步】：SET LOCAL ROLE ems_app 后本事务不能再做 superuser 写操作。
 *    SET LOCAL 随事务结束自动失效，不影响 commit 与后续连接。
 */
export async function assertVisibleInTx(
  tx: Prisma.TransactionClient,
  orgId: string,
  probe: (tx: Prisma.TransactionClient) => Promise<VisibilityProbe[]>
) {
  await tx.$executeRawUnsafe(`SET LOCAL ROLE ems_app`);
  await tx.$executeRawUnsafe(`SELECT set_config('app.current_org_id', $1, true)`, orgId);
  await tx.$executeRawUnsafe(`SELECT set_config('app.enforce_rls', 'true', true)`);
  const results = await probe(tx);
  for (const r of results) {
    const ok = r.actual === r.expected;
    console.log(`   ${ok ? "✅" : "❌"} RLS 可见性 [${r.label}]: 实际 ${r.actual} / 期望 ${r.expected}`);
    if (!ok)
      throw new Error(
        `RLS 可见性校验失败 [${r.label}]：实际 ${r.actual} != 期望 ${r.expected}（orgId/campusId 写错？事务已回滚）`
      );
  }
}

// ========== 单事务运行包装（§4.2）==========

/**
 * dry-run：执行 fn 但最后回滚（看真实写入条数又不留痕）。
 * apply：执行 fn 并提交。任一异常整体回滚。
 *
 * timeout=30min（1_800_000）：单事务阶段（如 03_students 逐个 upsert + 命中率门禁/RLS 回滚保护，
 *   设计上无法分批）在 prod 走 SSH 隧道时每 query 多 ~38ms 往返，大校区（井岸 113 = 5319 学生）单事务
 *   曾撞 10min 默认超时（`Transaction not found ... old closed transaction`，lessons #302）。dev 直连远快、
 *   远不到上限、零影响；30min 给隧道延迟 + 最大校区 ~3× 余量。量大阶段（08e 考勤 / 05_orders）已各自
 *   分批 createMany 逐批 commit，不依赖此 timeout。maxWait 不变（连接池获取快）。
 */
export async function runInTx<T>(
  prisma: PrismaClient,
  opts: EtlOptions,
  fn: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  if (opts.apply) {
    return prisma.$transaction(fn, { timeout: 1_800_000, maxWait: 30_000 });
  }
  // dry-run：在事务里跑完后强制回滚，验证逻辑可执行又不落库
  let result!: T;
  try {
    await prisma.$transaction(async (tx) => {
      result = await fn(tx);
      throw new DryRunRollback();
    }, { timeout: 1_800_000, maxWait: 30_000 });
  } catch (e) {
    if (!(e instanceof DryRunRollback)) throw e;
  }
  return result;
}

class DryRunRollback extends Error {}

export function listIdMaps(): string[] {
  return existsSync(IDMAP_DIR) ? readdirSync(IDMAP_DIR).filter((f) => f.endsWith(".json")) : [];
}
