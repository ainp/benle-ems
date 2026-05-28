/**
 * 种子数据：预设7个优惠政策
 * 运行：npx tsx scripts/seed-discount-policies.ts
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });

const POLICIES = [
  {
    name: "总经理优惠",
    type: 1, // 固定减免
    value: 0, // 自定义金额
    scope: 1, // 仅招新优惠 SKU
    applyTo: "all",
    needApproval: true,
    approverType: 1, // campus_admin审批
    description: "总经理特批优惠，由校长审批",
    sort: 1,
    status: 1,
  },
  {
    name: "教师子女",
    type: 1,
    value: 0,
    scope: 1,
    applyTo: "all",
    needApproval: true,
    approverType: 1,
    description: "教师子女优惠",
    sort: 2,
    status: 1,
  },
  {
    name: "大客户/企业优惠",
    type: 1,
    value: 0,
    scope: 1,
    applyTo: "all",
    needApproval: true,
    approverType: 1,
    description: "大客户或企业合作优惠",
    sort: 3,
    status: 1,
  },
  {
    name: "公关优惠",
    type: 1,
    value: 0,
    scope: 1,
    applyTo: "all",
    needApproval: true,
    approverType: 1,
    description: "公关关系优惠",
    sort: 4,
    status: 1,
  },
  {
    name: "员工子女",
    type: 2, // 特殊定价
    value: 80000, // 800元/季 = 80000分
    scope: 1,
    applyTo: "tuition", // type=2 不读 applyTo；按"先学费、溢出教材"分摊已内置
    needApproval: true,
    approverType: 1,
    description: "员工子女特殊定价：800元/季度（招新优惠 SKU 4 季合计 3200元）",
    sort: 5,
    status: 1,
  },
  {
    name: "二胎子女",
    type: 1,
    value: 0,
    scope: 1,
    applyTo: "all",
    needApproval: true,
    approverType: 1,
    description: "二胎子女优惠",
    sort: 6,
    status: 1,
  },
  {
    name: "特殊类别",
    type: 1,
    value: 0,
    scope: 0, // 全部课时类型可用（自定义金额）
    applyTo: "all",
    needApproval: true,
    approverType: 2, // 指定审批人（销售总监）
    approverUserId: null, // 需手动设置
    description: "特殊类别优惠，需由销售总监审批",
    sort: 7,
    status: 1,
  },
];

async function main() {
  console.log("开始插入优惠政策种子数据...");

  for (const policy of POLICIES) {
    // 通过名称去重（code 字段已移除）
    const existing = await prisma.discountPolicy.findFirst({
      where: { name: policy.name },
    });

    if (existing) {
      console.log(`  跳过已存在: ${policy.name}`);
      continue;
    }

    await prisma.discountPolicy.create({
      data: policy as Parameters<typeof prisma.discountPolicy.create>[0]["data"],
    });
    console.log(`  已创建: ${policy.name}`);
  }

  console.log("优惠政策种子数据插入完成！");
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
