// prisma/seed-data/reconcile.cjs
// re-id 收敛：把存量「随机 cuid」行的 id 对齐成语义固定 seed-* id（Codex stop-time review 第二项修复）。
//
// 背景：prod 手工建的课程/SKU/分类/优惠政策是随机 cuid；seedCatalog 按固定 seed-* id upsert
//   匹配不上随机 id 行 → 并行插入 → 升级翻倍重复。
// 机制：在每个 upsert 之前，按业务自然键找存量行；若其 id ≠ 目标 seed-* id，则 UPDATE 该行 id。
//   DB 外键默认 onUpdate:Cascade（已在 dev 实测：改 policy.id，引用它的 sku.renewalDiscountPolicyId
//   自动跟随）→ 改父行 id 时子表引用自动迁移，无需逐表手动 UPDATE。
// 安全：检测到「目标 id 已存在 + 另有随机行命中同自然键」或「同自然键命中多行」的异常重复态 →
//   抛错，人工介入，绝不静默 merge/删除。
//
// 幂等：全新库（无行）→ 返回 'none' 交给 upsert create；已对齐（id 已是目标）→ 'already' 跳过。

/**
 * 按自然键把存量行的 id 收敛成目标固定 id。
 * @param {object} model    prisma delegate，如 prisma.discountPolicy
 * @param {object} where    业务自然键 where（非主键），如 { name, businessType }
 * @param {string} targetId 目标 seed-* 固定 id
 * @param {string} label    日志/报错标签
 * @returns {Promise<'none'|'already'|'reid'>}
 */
async function reconcileId(model, where, targetId, label) {
  const matches = await model.findMany({ where, select: { id: true } });
  if (matches.length === 0) return "none"; // 全新库：交给后续 upsert create
  if (matches.length > 1) {
    throw new Error(
      `[reconcile] 自然键重复，需人工介入：${label} ${JSON.stringify(where)} 命中 ${matches.length} 行 [${matches
        .map((m) => m.id)
        .join(", ")}]`
    );
  }
  const cur = matches[0].id;
  if (cur === targetId) return "already"; // 已对齐，幂等跳过
  const exists = await model.findUnique({ where: { id: targetId }, select: { id: true } });
  if (exists) {
    throw new Error(
      `[reconcile] 冲突，需人工介入：${label} 目标 id ${targetId} 已存在，但另有 id=${cur} 命中同自然键 ${JSON.stringify(
        where
      )}（疑似 seed 已部分跑过产生重复）`
    );
  }
  await model.update({ where: { id: cur }, data: { id: targetId } }); // re-id；cascade 自动迁子引用
  console.log(`  ↻ re-id ${label}: ${cur} → ${targetId}`);
  return "reid";
}

module.exports = { reconcileId };
