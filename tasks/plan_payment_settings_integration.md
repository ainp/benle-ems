# 支付凭证管理 · 收款账户整合 · 轮换人工开关（Plan）

> 用户 4 问 → 拍板：校区行内「收款账户」按钮 + 轮换默认开(org+渠道级) + 文档脚本和 3/4 全做。
> 无 schema 改动（轮换开关复用 SystemConfig key-value，零 migration）。

## 现状（调研结论）
- `MerchantAccount`（per campus+channel）只存 `credentialRef` 引用，私钥走 sops（路线 A）。
- `resolvePayeeAccount`：池 = 同 org+同 channel+status=1+credentialRef 非空；池≥2 轮换，<2 退化本校自收。**纯数据驱动，无人工开关**。
- prod 仅印象城旗舰配了 `YINXIANGCHENG`，HQ 微信/支付宝池均=1 → 当前无真实轮换。
- 系统设置「收款账户」「校区管理」各自独立 tab。

## 一、文档（问题1/2）
- [ ] `docs/payment-credential-management.md` — 端到端凭证管理流程（3 对象解耦 + 6 步上线 + sops 机制 + 字面量陷阱）
- [ ] `scripts/merchant-cred.sh` — 模式 B：list / verify（三层防字面量）/ encrypt（拉 VPS 明文加密留痕）/ template（生成写值模板命令，真实值仍人工写）

## 二、轮换人工开关（问题4，后端·资金红线）
- [ ] `system-config.service.ts`：
  - key = `rotation_enabled.{orgId}.{channel}`，默认 true（无配置=开，保持历史行为；仅显式 "0"/"false" 关闭）
  - `getRotationEnabled(orgId, channel)` / `getRotationEnabledMapByCampus(campusId)` / `updateRotationEnabledByCampus(campusId, channel, enabled, ctx)`
- [ ] `finance-payment.service.ts:resolvePayeeAccount`：`effectivePool = rotationEnabled ? pool : []`，后续全用 effectivePool（off ≡ 池视空 → 本校自收，人工指定一并被既有守卫拒绝）
- [ ] `finance-payment.service.ts:listPayeeAccountCandidates`：off 返回 []（前端不出选择器）
- [ ] `/api/admin/system-configs/rotation-enabled/route.ts`：GET ?campusId=（settings:read）；PATCH（**super_admin only**，资金敏感）

## 三、收款账户整合进校区管理（问题3，前端）
- [ ] `campus-merchant-accounts-dialog.tsx` 新组件：顶部集团级轮换开关 2 个 Switch（微信/支付宝，文案「按集团法人生效」，非 super_admin disabled）+ 该校区 wechat/alipay 账户列表（编辑/启停/新增，复用 `MerchantAccountFormDialog`）
- [ ] `campuses-tab.tsx` 操作列加「收款账户」按钮 → 打开弹窗
- [ ] 保留独立「收款账户」tab 作全局总览（用户已选保留）

## 四、验证
- [x] dev 后端：verify-rotation-switch-dev.mts 11/11（单元4 + resolvePayee5 + candidates2）
- [x] dev 回归：verify-payment-rotation-dev.mts 19/19（默认开关 on 行为不变）
- [x] dev 前端：verify-campus-merchant-dialog-dev.mjs 8/8（按钮→弹窗→Switch→toast→持久化）
- [x] dev 脚本：merchant-cred.sh template/list/verify 三件套全绿（印象城三层校验长度全对）
- [x] `tsc --noEmit` 0 错 + `npm run db:check-drift` 绿（无 schema 改动）
- [x] prod 部署（commit d2376d0 → ssh-deploy exit 0 健康探测通过）+ 验证全绿：
  merchant-cred 三层✓ + 5容器健康✓ + 印象城 credentialRef✓ + rotation_enabled 残留[]✓
  + 新 API route 产物✓ + prod UI 弹窗 best-effort 5/5✓。开关默认 on → 零行为变化。
  lessons #279 沉淀。

## 资金红线（不可破）
- 体育中心 credentialRef 仍空，绝不借印象城凭证。
- 开关 off 强制本校自收，绝不静默回退全局商户造假账。
- 人工指定收款账户在 off 时必须失效（一致性，复用既有「不在池内」守卫）。
