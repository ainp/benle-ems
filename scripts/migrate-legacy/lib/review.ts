/**
 * review.ts — 迁移「人工核验物」统一工具（设计原则见 tasks/plan_migration_review_system.md）
 *
 * 铁律：
 *  1. 人类可用键：worklist 必含 学生姓名/手机号/校区名/旧系统业务ID/订单号 等人能在新旧 UI 定位的列；
 *     cuid 只作为机器回灌键放【最后一列】。
 *  2. 三态闭环：`_review/<phase>_<topic>_worklist.<target>[.d<dept>].csv`（机器建议值+空决策列）
 *     → 人工填完另存 `_reviewed.csv` → 消费脚本读取回灌。
 *  3. 零静默丢弃：阶段残留 >0 必须 writeWorklist 落盘（dry-run 也写），不许只打 console 计数器。
 *  4. 登记簿：每次写盘自动更新 `_review/REGISTRY.md`（核验物/生成脚本/行数/时间）。
 */
import * as fs from "node:fs";
import * as path from "node:path";
import type { PrismaClient } from "@prisma/client";

const ROOT = path.join(__dirname, "..");
export const REVIEW_DIR = path.join(ROOT, "_review");

type Client = Pick<PrismaClient, "student" | "order" | "class">;

// ---------- 身份增列（人类可用键） ----------

export type StudentBrief = {
  name: string; mobile: string; campusName: string; legacyStudentId: string;
};

/** 反向 idmap：新 id → 旧 id（合并 _idmap 下某阶段某 target 的全部 dept 文件） */
export function loadReverseIdMap(phase: string, target: "dev" | "prod", table: string): Map<string, string> {
  const dir = path.join(ROOT, "_idmap");
  const re = new RegExp(`^${phase}\\.${target}(\\.d\\d+)?\\.json$`);
  const out = new Map<string, string>();
  for (const f of fs.readdirSync(dir)) {
    if (!re.test(f)) continue;
    const m = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"))[table] ?? {};
    for (const [oldId, newId] of Object.entries(m)) out.set(newId as string, oldId);
  }
  return out;
}

/** 学生增列：姓名/手机/校区名/旧系统学生ID（旧 UI 按姓名或手机可查） */
export async function enrichStudents(
  prisma: Client, target: "dev" | "prod", studentIds: string[],
): Promise<Map<string, StudentBrief>> {
  const ids = [...new Set(studentIds)];
  const reverse = loadReverseIdMap("03_students", target, "student");
  const out = new Map<string, StudentBrief>();
  for (let i = 0; i < ids.length; i += 2000) {
    const batch = await prisma.student.findMany({
      where: { id: { in: ids.slice(i, i + 2000) } },
      select: { id: true, name: true, mobile: true, campus: { select: { name: true } } },
    });
    for (const s of batch) {
      out.set(s.id, {
        name: s.name, mobile: s.mobile ?? "",
        campusName: s.campus?.name ?? "",
        legacyStudentId: reverse.get(s.id) ?? "",
      });
    }
  }
  return out;
}

/** 订单增列：订单号/状态（新 UI 按订单号可查） */
export async function enrichOrders(
  prisma: Client, orderIds: string[],
): Promise<Map<string, { orderNo: string; status: number }>> {
  const ids = [...new Set(orderIds)].filter(Boolean);
  const out = new Map<string, { orderNo: string; status: number }>();
  for (let i = 0; i < ids.length; i += 2000) {
    const batch = await prisma.order.findMany({
      where: { id: { in: ids.slice(i, i + 2000) } },
      select: { id: true, orderNo: true, status: true },
    });
    for (const o of batch) out.set(o.id, { orderNo: o.orderNo, status: o.status });
  }
  return out;
}

/** 班级增列：班级名/校区名 */
export async function enrichClasses(
  prisma: Client, classIds: string[],
): Promise<Map<string, { name: string; campusName: string }>> {
  const ids = [...new Set(classIds)].filter(Boolean);
  const out = new Map<string, { name: string; campusName: string }>();
  for (let i = 0; i < ids.length; i += 2000) {
    const batch = await prisma.class.findMany({
      where: { id: { in: ids.slice(i, i + 2000) } },
      select: { id: true, name: true, campus: { select: { name: true } } },
    });
    for (const c of batch) out.set(c.id, { name: c.name, campusName: c.campus?.name ?? "" });
  }
  return out;
}

// ---------- worklist 写盘 + 登记簿 ----------

function csvEscape(v: unknown): string {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export type WorklistOptions = {
  phase: string;            // 如 "06m_class_hours"
  topic: string;            // 如 "unresolved_course"
  target: "dev" | "prod";
  dept?: number;            // 按校区生成时带上
  note: string;             // 文件头注释：这是什么、人工要做什么、填完放哪
  header: string[];         // 列名；约定：人类可用键在前，机器回灌键（cuid）放最后
  rows: unknown[][];
};

/** 写人工核验工作表。返回路径；rows 为空时不写盘（返回 null）。 */
export function writeWorklist(o: WorklistOptions): string | null {
  if (o.rows.length === 0) return null;
  fs.mkdirSync(REVIEW_DIR, { recursive: true });
  const dept = o.dept ? `.d${o.dept}` : "";
  const file = path.join(REVIEW_DIR, `${o.phase}_${o.topic}_worklist.${o.target}${dept}.csv`);
  const stamp = new Date().toISOString().slice(0, 19).replace("T", " ");
  const lines = [
    `# ${o.note}`,
    `# 生成: ${stamp} | 阶段: ${o.phase} | 共 ${o.rows.length} 条`,
    `# 终审后另存为同名 _reviewed.csv（决策列填好），消费脚本读取回灌`,
    o.header.map(csvEscape).join(","),
    ...o.rows.map((r) => r.map(csvEscape).join(",")),
  ];
  fs.writeFileSync(file, lines.join("\n") + "\n");
  updateRegistry(o, path.basename(file));
  return file;
}

/** 登记簿：_review/REGISTRY.md 一行一核验物（同名覆盖更新，表格连续无空行） */
function updateRegistry(o: WorklistOptions, fileName: string) {
  const reg = path.join(REVIEW_DIR, "REGISTRY.md");
  const stamp = new Date().toISOString().slice(0, 10);
  const line = `| ${fileName} | ${o.phase} | ${o.rows.length} | ${stamp} | ${o.note.split("。")[0].slice(0, 60)} |`;
  // 提取已有数据行（| 开头，排除表头/分隔行/同名），追加新行后整体重建
  const existing = fs.existsSync(reg)
    ? fs.readFileSync(reg, "utf8").split("\n").filter((l) =>
        l.startsWith("| ") && !l.startsWith("| 文件 |") && !l.startsWith(`| ${fileName} |`))
    : [];
  existing.push(line);
  const out = [
    "# 人工核验物登记簿（writeWorklist 自动维护）",
    "",
    "| 文件 | 阶段 | 行数 | 生成时间 | 说明 |",
    "|---|---|---|---|---|",
    ...existing,
    "",
  ].join("\n");
  fs.writeFileSync(reg, out);
}
