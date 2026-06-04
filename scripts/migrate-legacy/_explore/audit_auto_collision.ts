/**
 * audit_auto_collision - 审计 school_alias_reviewed.d<N>.csv 的 auto:* 桶同分/同码候选碰撞（lessons #238）
 *
 * 背景：03b 的 cn_contains（子串包含）/ initials_exact（首字母码）/ fullpy_exact（全拼）/ cn_exact 均走
 * argmax-top1（better() 取 conf 最大者），**字典存在多个同分/同码候选时机器任选其一、可能选错**。
 * worklist 脚本只覆盖 conf<0.85 的 low+none 桶，auto 桶（≥0.85）的碰撞无人复核——本脚本补这一环。
 *
 * 对产物中每条 auto:* 映射，按其 method 在目标库字典（city 取自 campus-config）里重算**全部**匹配候选：
 *   · cn_exact      : c.chinese === dirty
 *   · cn_contains   : c.chinese.includes(dirty) || (c.coreChinese.length>=2 && dirty.includes(c.coreChinese))
 *   · initials_exact: up === c.full || up === c.noPrefix
 *   · fullpy_exact  : c.py === low
 * 候选数 ≥2 = 歧义/碰撞（机器在多候选中任选，须人工指定或放弃）；=1 = 唯一命中（安全）；=0 = 异常（机器候选已不在字典）。
 *
 *   npx tsx scripts/migrate-legacy/_explore/audit_auto_collision.ts --dept=116
 */
import "dotenv/config";
import { config } from "dotenv";
import { PrismaClient } from "@prisma/client";
import { pinyin } from "pinyin-pro";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getCampusConfig } from "../campus-config";
config({ path: ".env.development.local" });

const deptArg = process.argv.find((a) => a.startsWith("--dept="));
const DEPT = deptArg ? parseInt(deptArg.split("=")[1], 10) : NaN;
if (Number.isNaN(DEPT)) { console.error("❌ 需 --dept=N"); process.exit(1); }
const CITY = getCampusConfig(DEPT).city;
const ROOT = join(process.cwd(), "scripts/migrate-legacy");

// 复刻 03b helper（保持一致）
const initials = (s: string) =>
  pinyin(s, { pattern: "first", type: "array", toneType: "none" }).join("").toUpperCase().replace(/[^A-Z]/g, "");
const fullpy = (s: string) =>
  pinyin(s, { type: "array", toneType: "none" }).join("").toLowerCase().replace(/[^a-z]/g, "");
const norm = (s: string) => s.trim().replace(/\s+/g, "");
const core = (name: string) =>
  name.replace(/^珠海市?/, "").replace(/^[一-龥]{1,4}区/, "").replace(/[一-龥]{1,4}镇/, "")
    .replace(/(幼儿园|小学|初级中学|中学|学校|实验学校)$/, "");

interface Cand { name: string; level: string; full: string; noPrefix: string; py: string; chinese: string; coreChinese: string; }

async function main() {
  const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL });
  const dicts = await prisma.schoolDict.findMany({ where: { city: CITY }, select: { name: true, level: true } });
  await prisma.$disconnect();
  const all: Cand[] = dicts.map((d) => ({
    name: d.name, level: d.level,
    full: initials(d.name), noPrefix: initials(d.name.replace(/^珠海市?/, "")),
    py: fullpy(d.name), chinese: d.name, coreChinese: core(d.name),
  }));
  console.log(`SchoolDict ${CITY}: ${all.length} 条\n`);

  // 读产物 auto 桶
  const prod = readFileSync(join(ROOT, `school_alias_reviewed.d${DEPT}.csv`), "utf8");
  interface Item { dirty: string; picked: string; method: string; }
  const items: Item[] = [];
  for (const line of prod.split("\n")) {
    if (!line || line.startsWith("#") || line.startsWith("dirty,")) continue;
    const [dirty, name, , note] = line.split(",");
    if (!note || !note.startsWith("auto:")) continue;
    const method = note.split(":")[1];
    items.push({ dirty: norm(dirty), picked: name.trim(), method });
  }

  const isSub = (a: string, b: string) => { let i = 0; for (let k = 0; k < b.length && i < a.length; k++) if (b[k] === a[i]) i++; return i === a.length; };
  const candsOf = (dirty: string, method: string): Cand[] => {
    const up = dirty.toUpperCase().replace(/[^A-Z]/g, "");
    const low = dirty.toLowerCase().replace(/[^a-z]/g, "");
    return all.filter((c) => {
      switch (method) {
        case "cn_exact": return c.chinese === dirty;
        case "cn_contains": return c.chinese.includes(dirty) || (c.coreChinese.length >= 2 && dirty.includes(c.coreChinese));
        case "initials_exact": return up === c.full || up === c.noPrefix;
        case "fullpy_exact": return c.py === low;
        // low 桶（conf<0.85）：子序列/包含，宽松匹配，候选数 ≥2 极常见
        case "initials_subseq": return (isSub(up, c.full) && up.length / c.full.length >= 0.45) || (isSub(up, c.noPrefix) && up.length / c.noPrefix.length >= 0.5);
        case "fullpy_contains": return low.length >= 4 && (c.py.includes(low) || low.includes(c.py));
        default: return false;
      }
    });
  };

  // --verify：产物 reviewed.d<N>.csv 所有 matched_name 命中 city 字典（提前拦 03_students fail-fast）
  if (process.argv.includes("--verify")) {
    const dictNames = new Set(all.map((c) => c.name));
    const miss: string[] = [];
    for (const line of prod.split("\n")) {
      if (!line || line.startsWith("#") || line.startsWith("dirty,")) continue;
      const p = line.split(",");
      if (p[1] && !dictNames.has(p[1].trim())) miss.push(`${p[0]} → ${p[1]}`);
    }
    console.log(`=== 产物 name 命中字典验证（dept=${DEPT}）===`);
    if (miss.length) { miss.forEach((x) => console.log("❌ 缺失: " + x)); console.log(`\n${miss.length} 条 name 不在 city=${CITY} 字典（dev 预演会 fail-fast）`); }
    else console.log(`✅ 产物全部 name 命中 city=${CITY} 字典（${prod.split("\n").filter((l) => l && !l.startsWith("#") && !l.startsWith("dirty,")).length} 条映射）`);
    return;
  }

  // --low：分析 draft low 桶（0<conf<0.85）唯一性，量化可安全捞回子集
  if (process.argv.includes("--low")) {
    const draft = readFileSync(join(ROOT, `_data/school_alias_draft.d${DEPT}.csv`), "utf8");
    const re = /^"([^"]*)",([^,]*),([^,]*),"([^"]*)",([^,]*),([\-0-9.]+),(.*)$/;
    const onlyMulti = process.argv.includes("--multi");
    let uniq = 0, uniqFreq = 0, multi = 0, multiFreq = 0, zero = 0;
    const uniqRows: string[] = [];
    const uniqEmit: string[] = [];
    interface M { dirty: string; freq: number; level: string; method: string; pick: string; cs: Cand[]; }
    const multiRows: M[] = [];
    for (const line of draft.split("\n")) {
      const mt = line.match(re);
      if (!mt) continue;
      const dirty = norm(mt[1]), level = mt[2], freq = parseInt(mt[3], 10), pick = mt[4], conf = parseFloat(mt[6]);
      const method = mt[7].replace(/_REVIEW$/, "").replace(/_np$/, "");
      if (!(conf > 0 && conf < 0.85)) continue;
      const cs = candsOf(dirty, method);
      if (cs.length === 1) {
        uniq++; uniqFreq += freq; uniqRows.push(`   唯一 [${method}] "${dirty}" (freq=${freq}) → ${cs[0].name}`);
        // 仅同学段才 emit：脏名所在列 level 必须 == 候选 level，否则学段不符误配（如小学列"园林"→园林幼儿园，Codex stop-time d116 #239）
        if (cs[0].level === level) uniqEmit.push(`${dirty},${cs[0].name},${cs[0].level}`);
        else uniqRows.push(`   ⚠️ 学段不符跳过emit（脏名列=${level}/候选=${cs[0].level}）: "${dirty}" → ${cs[0].name}`);
      }
      else if (cs.length >= 2) { multi++; multiFreq += freq; multiRows.push({ dirty, freq, level, method, pick, cs }); }
      else { zero++; }
    }
    if (onlyMulti) {
      // 收窄启发式：DISTRICT 过滤（吉大校区在香洲区，学生学校以香洲为主）
      const DISTRICT = process.argv.find((a) => a.startsWith("--district="))?.split("=")[1] ?? "香洲区";
      console.log(`=== low 桶多候选明细（按 freq 降序；优先${DISTRICT}候选收窄）===\n`);
      multiRows.sort((a, b) => b.freq - a.freq).forEach((m, i) => {
        const inD = m.cs.filter((c) => c.name.includes(DISTRICT));
        const outD = m.cs.filter((c) => !c.name.includes(DISTRICT));
        console.log(`${i + 1}. "${m.dirty}"  level=${m.level} freq=${m.freq}  [${m.method}]  机器初选→ ${m.pick}`);
        console.log(`   ${DISTRICT}候选(${inD.length}): ${inD.map((c) => `${c.name.replace(/^珠海市?香洲区/, "")}(${c.level})`).join(" / ") || "无"}`);
        console.log(`   其他区候选: ${outD.length} 所${outD.length <= 4 ? " → " + outD.map((c) => c.name.replace(/^珠海市?/, "")).join(" / ") : "（略）"}`);
        console.log("");
      });
      console.log(`多候选 ${multi} 条 / ${multiFreq} 学生`);
      return;
    }
    if (process.argv.includes("--emit")) { uniqEmit.forEach((r) => console.log(r)); return; }
    console.log("=== low 桶唯一性分析（按当前匹配法重算候选）===");
    uniqRows.forEach((r) => console.log(r));
    console.log(`\nlow 桶：唯一候选 ${uniq} 条/${uniqFreq} 学生（可较安全捞回）/ 多候选 ${multi} 条/${multiFreq} 学生（歧义需业务确认）/ 零候选 ${zero} 条`);
    return;
  }

  const collisions: Item[] = [], unique: Item[] = [], orphan: Item[] = [];
  for (const it of items) {
    const cs = candsOf(it.dirty, it.method);
    if (cs.length >= 2) {
      collisions.push(it);
      console.log(`⚠️ 碰撞 [${it.method}] "${it.dirty}" 机器选→ ${it.picked}`);
      for (const c of cs) console.log(`      候选: ${c.name} (${c.level})${c.name === it.picked ? "  ← 机器选这个" : ""}`);
    } else if (cs.length === 1) {
      unique.push(it);
    } else {
      orphan.push(it);
      console.log(`❓ 零候选 [${it.method}] "${it.dirty}" 机器选→ ${it.picked}（字典已查无，需核）`);
    }
  }
  console.log(`\n=== 审计汇总（dept=${DEPT}）===`);
  console.log(`auto 桶共 ${items.length} 条：唯一命中 ${unique.length}（安全可固化 filled）/ 碰撞歧义 ${collisions.length}（须裁决或放弃）/ 零候选 ${orphan.length}（须核）`);
  if (collisions.length) console.log(`碰撞项: ${collisions.map((c) => c.dirty).join(", ")}`);
  if (orphan.length) console.log(`零候选项: ${orphan.map((c) => c.dirty).join(", ")}`);
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
