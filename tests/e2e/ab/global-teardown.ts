/**
 * A/B 对比测试 — 全局 teardown
 * 读取截图 manifest → 生成 HTML 对比报告
 */
import { generateComparisonReport } from "./helpers/report-generator";

async function globalTeardown() {
  try {
    const reportPath = generateComparisonReport();
    if (reportPath) {
      console.log(`\n✅ A/B 对比报告已生成: ${reportPath}\n`);
    }
  } catch (error) {
    console.error("生成对比报告时出错:", error);
  }
}

export default globalTeardown;
