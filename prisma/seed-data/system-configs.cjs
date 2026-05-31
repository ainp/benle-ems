// prisma/seed-data/system-configs.cjs
// 系统配置种子（续费门槛 + 销售月目标），与 prod 1:1。
//
// 单一真相源：dev seed.ts(tsx) 与 prod seed-prod.cjs(node) 共同 require 本文件。
//
// ⚠️ key 字符串与默认值跨 TS/CJS 边界无法直接 import，须与
//    src/services/system-config.service.ts:SYSTEM_CONFIG_KEYS / DEFAULT_SALES_MONTH_TARGET_CENTS / RENEW_THRESHOLD_DEFAULTS
//    保持一致（dev seed.ts 末尾有断言校验）。

// 与 system-config.service.ts 对齐的 key/值（金额「分」）
const SYSTEM_CONFIGS = [
  { key: "renew_threshold_rolling",     value: "40",      description: "rolling 形态续费门槛课时数" },
  { key: "renew_threshold_seasonal",    value: "30",      description: "seasonal 形态续费门槛课时数" },
  { key: "sales_month_target.default",  value: "5000000", description: "全局默认销售月目标（分，¥50,000）" },
];

async function loadSystemConfigs(prisma) {
  for (const c of SYSTEM_CONFIGS) {
    await prisma.systemConfig.upsert({
      where: { key: c.key },
      update: { value: c.value, description: c.description },
      create: { key: c.key, value: c.value, description: c.description },
    });
  }
  console.log(`  ✓ 系统配置: ${SYSTEM_CONFIGS.length} 项（续费门槛 + 月目标）`);
  return SYSTEM_CONFIGS.length;
}

module.exports = { loadSystemConfigs, SYSTEM_CONFIGS };
