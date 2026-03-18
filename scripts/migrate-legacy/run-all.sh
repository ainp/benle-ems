#!/bin/bash
set -euo pipefail

# ========================================
# 旧数据迁移 - 全量执行脚本
# 按依赖顺序执行 10 个迁移脚本
# ========================================

echo "============================================"
echo "  EMS 旧数据迁移 - 全量执行"
echo "============================================"
echo ""
echo "⚠️  警告: 此脚本会向新数据库写入大量数据"
echo "⚠️  请确保:"
echo "    1. 新数据库已完成 prisma migrate deploy"
echo "    2. LEGACY_DB_* 环境变量已配置"
echo "    3. 新数据库为空或已备份"
echo ""
read -p "确认继续? (y/N) " -n 1 -r
echo ""
if [[ ! $REPLY =~ ^[Yy]$ ]]; then
  echo "已取消"
  exit 1
fi

DIR="$(cd "$(dirname "$0")" && pwd)"

run_step() {
  local step=$1
  local desc=$2
  echo ""
  echo "===== [$step] $desc ====="
  npx tsx "$DIR/$step.ts"
  echo "===== [$step] 完成 ====="
}

run_step "01_system"      "系统基础(校区/用户/角色/字典)"
run_step "02_students"    "学生信息"
run_step "03_leads"       "线索与跟进"
run_step "04_products"    "课程数据"
run_step "05_orders"      "订单与合同"
run_step "06_payments"    "支付与钱包"
run_step "07_class_hours" "课时与Ledger重建"
run_step "08_classes"     "教务(班级/排课/考勤/作业)"
run_step "09_promotions"  "优惠(组合/券/码)"
run_step "10_finance"     "财务审计(监管/对账)"

echo ""
echo "============================================"
echo "  ✅ 全部迁移完成!"
echo "============================================"
