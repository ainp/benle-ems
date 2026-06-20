#!/usr/bin/env node
/**
 * 七牛云 bucket 全量清空（不可逆操作）
 *
 * 用法（被 deploy.sh prod db-reset 调用，亦可独立使用）：
 *   node scripts/wipe-qiniu-bucket.mjs                # dry-run，仅列 key 数
 *   node scripts/wipe-qiniu-bucket.mjs --execute      # 实际删除
 *
 * 凭据来源：环境变量 QINIU_ACCESS_KEY / QINIU_SECRET_KEY / QINIU_BUCKET
 *
 * 安全设计（三道防线）：
 *   1. dry-run 默认（不传 --execute 仅列数）
 *   2. --execute 模式下要求 stdin 输入 "WIPE-QINIU" 二次确认
 *   3. bucket 名硬校验：包含 "prod" 时必须额外 --i-know-this-is-prod 才放行
 */
import qiniu from "qiniu";
import readline from "readline";

const args = new Set(process.argv.slice(2));
const EXECUTE = args.has("--execute");
const FORCE_PROD = args.has("--i-know-this-is-prod");

const AK = process.env.QINIU_ACCESS_KEY;
const SK = process.env.QINIU_SECRET_KEY;
const BUCKET = process.env.QINIU_BUCKET;

if (!AK || !SK || !BUCKET) {
  console.error("❌ 缺 QINIU_ACCESS_KEY / QINIU_SECRET_KEY / QINIU_BUCKET");
  process.exit(1);
}

console.log(`📦 目标 bucket: ${BUCKET}`);
console.log(`🔑 AK 前缀: ${AK.slice(0, 6)}...（脱敏）`);
console.log(`🔧 模式: ${EXECUTE ? "EXECUTE（将真实删除）" : "DRY-RUN（仅统计）"}`);

if (EXECUTE && BUCKET.toLowerCase().includes("prod") && !FORCE_PROD) {
  console.error(
    `\n❌ 拒绝清空疑似生产 bucket "${BUCKET}"。\n   如确定要清空，加 --i-know-this-is-prod 参数重跑。`,
  );
  process.exit(2);
}

const mac = new qiniu.auth.digest.Mac(AK, SK);
const config = new qiniu.conf.Config();
// 走 HTTPS（443）而非默认明文 HTTP：更稳定，规避中间网络设备 / 代理对大 POST body 的干扰
// （症状：明文 POST /batch 5s 内收不到响应 → urllib ResponseTimeoutError）。
config.useHttpsDomain = true;
const bucketManager = new qiniu.rs.BucketManager(mac, config);

/** 分页拉全部 key */
async function listAllKeys() {
  const keys = [];
  let marker = "";
  let page = 0;
  while (true) {
    page++;
    const { resp, data } = await new Promise((resolve, reject) => {
      bucketManager.listPrefix(
        BUCKET,
        { limit: 1000, marker },
        (err, body, info) => (err ? reject(err) : resolve({ resp: info, data: body })),
      );
    });
    if (resp.statusCode !== 200) {
      throw new Error(`listPrefix 失败 ${resp.statusCode}: ${JSON.stringify(data)}`);
    }
    const items = data.items ?? [];
    items.forEach((it) => keys.push(it.key));
    process.stdout.write(`\r  第 ${page} 页 累计 ${keys.length} 个 key...`);
    if (!data.marker) break;
    marker = data.marker;
  }
  process.stdout.write("\n");
  return keys;
}

/** 单批删除（七牛 batch 单次最多 1000 op），Promise 化便于 try/catch 重试 */
function batchDeleteOnce(ops) {
  return new Promise((resolve, reject) => {
    bucketManager.batch(ops, (err, body, info) =>
      err ? reject(err) : resolve({ resp: info, data: body }),
    );
  });
}

/** 批量删除：小批 + 每批重试，规避默认 5s timeout（1000-op 单批 POST 处理超时）。 */
async function batchDelete(keys) {
  // 1000→200：单批 body / 七牛侧处理量降 5 倍，单请求耗时稳稳落在 5s timeout 内。
  const CHUNK = 200;
  const MAX_RETRY = 3;
  let okCount = 0;
  let failCount = 0;
  for (let i = 0; i < keys.length; i += CHUNK) {
    const batch = keys.slice(i, i + CHUNK);
    const ops = batch.map((k) => qiniu.rs.deleteOp(BUCKET, k));
    for (let attempt = 1; ; attempt++) {
      try {
        const { resp, data } = await batchDeleteOnce(ops);
        if (resp.statusCode === 200 || resp.statusCode === 298) {
          const results = data ?? [];
          results.forEach((r) => (r.code === 200 ? okCount++ : failCount++));
        } else {
          failCount += batch.length;
          console.error(`\n  批次 ${i}-${i + batch.length} HTTP ${resp.statusCode}`);
        }
        break; // 本批已完成（即便部分 key 失败），跳出重试循环
      } catch (e) {
        if (attempt > MAX_RETRY) {
          failCount += batch.length;
          console.error(`\n  批次 ${i}-${i + batch.length} 重试 ${MAX_RETRY} 次仍失败：${(e && e.message ? e.message.split("\n")[0] : e)}`);
          break;
        }
        const backoff = 500 * attempt; // 线性退避 0.5 / 1 / 1.5s
        process.stdout.write(`\n  批次 ${i}-${i + batch.length} 第 ${attempt} 次超时/出错，${backoff}ms 后重试...`);
        await new Promise((r) => setTimeout(r, backoff));
      }
    }
    process.stdout.write(`\r  已处理 ${Math.min(i + CHUNK, keys.length)}/${keys.length}（成功 ${okCount}, 失败 ${failCount}）`);
  }
  process.stdout.write("\n");
  return { okCount, failCount };
}

async function confirmStdin(prompt, expected) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise((resolve) => rl.question(prompt, (a) => resolve(a)));
  rl.close();
  return answer.trim() === expected;
}

async function main() {
  console.log("\n→ 列举全部对象 key（分页 1000/页）...");
  const keys = await listAllKeys();
  console.log(`\n📊 bucket "${BUCKET}" 当前对象总数: ${keys.length}`);

  if (keys.length === 0) {
    console.log("✅ bucket 已是空的，无需操作");
    process.exit(0);
  }

  // 抽样展示前 5 个 key
  console.log(`\n样本 key（前 5 个）：`);
  keys.slice(0, 5).forEach((k) => console.log(`  - ${k}`));

  if (!EXECUTE) {
    console.log("\nℹ️  dry-run 完成；如需真实删除，加 --execute 重跑（生产 bucket 需再加 --i-know-this-is-prod）");
    process.exit(0);
  }

  // 二次确认
  const ok = await confirmStdin(
    `\n⚠️  即将删除 bucket "${BUCKET}" 中全部 ${keys.length} 个对象（不可逆）。\n   输入 WIPE-QINIU 确认: `,
    "WIPE-QINIU",
  );
  if (!ok) {
    console.log("已取消");
    process.exit(0);
  }

  console.log("\n→ 开始批量删除...");
  const { okCount, failCount } = await batchDelete(keys);
  console.log(`\n🎉 删除完成：成功 ${okCount} / 失败 ${failCount}`);
  process.exit(failCount > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error("❌ 执行失败:", e);
  process.exit(1);
});
