import "next-auth";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      name?: string | null;
      email?: string | null;
      image?: string | null;
      roles: string[];
      campusIds: string[];
      mustChangePassword: boolean;
      /** M2.2 加盟模式：可见 organization id 集合（受限模式）；orgScopeAll=true 时忽略此字段 */
      orgIds: string[];
      /** M2.2 加盟模式：true=可见所有 Organization（super_admin / hq_*）；false=仅 orgIds */
      orgScopeAll: boolean;
      /** M2.2 加盟模式：用户在各 Organization 内的 scopeRole（hq_admin / hq_finance / franchisee_owner 等） */
      scopeRoles: string[];
      /** M3-A：总部财务身份（roles 含 super_admin OR scopeRoles 含 hq_finance）— 用于切片生成/核销/重置三动作 */
      isHqFinance: boolean;
    };
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id?: string;
    roles?: string[];
    campusIds?: string[];
    credentialVersion?: number;
    mustChangePassword?: boolean;
    orgIds?: string[];
    orgScopeAll?: boolean;
    scopeRoles?: string[];
    isHqFinance?: boolean;
  }
}
