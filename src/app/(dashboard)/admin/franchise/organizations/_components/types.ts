/**
 * 加盟商管理页面共享类型（M2.3 + M2.4 阶段 6.5 迁移）
 *
 * 原定义位置：src/app/(dashboard)/settings/franchise-agreements-sub-tab.tsx
 * 迁移到 _components 后供 form-dialog / terminate-dialog / agreements-tab 复用
 */
export interface FranchiseAgreementRow {
  id: string;
  organizationId: string;
  contractNo: string;
  effectiveFrom: string;
  effectiveTo: string;
  status: number;
  royaltyRate: string;
  royaltyBase: string;
  monthlyManagementFee: string;
  minMonthlyRevenue: string | null;
  settlementDay: number;
  contractPdfUrl: string | null;
  signedAt: string | null;
  terminatedAt: string | null;
  terminationReason: string | null;
  createdAt: string;
  organization?: { id: string; code: string; name: string; type: "direct" | "franchisee"; status: number };
}
