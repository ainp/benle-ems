/**
 * 收款账户共享类型（多商户）
 * 原属 merchant-accounts-tab.tsx；系统设置「收款账户」Tab 下线后（入口收编到校区管理行内弹窗），类型抽离至此供弹窗复用。
 */

export interface AccountRow {
  id: string;
  campusId: string;
  campus: { id: string; name: string };
  channel: "wechat" | "alipay";
  name: string;
  credentialRef: string | null;
  status: number;
  weight: number | null;
  dailyLimitCents: number | null;
  monthlyLimitCents: number | null;
  createdAt: string;
}
