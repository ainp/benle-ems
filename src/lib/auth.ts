import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { compare } from "bcryptjs";
import { prisma } from "./prisma";

/** DB 校验间隔（毫秒）— 停用后最多 60 秒生效 */
const DB_CHECK_INTERVAL = 60_000;

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [
    Credentials({
      name: "密码登录",
      credentials: {
        username: { label: "用户名", type: "text" },
        password: { label: "密码", type: "password" },
      },
      async authorize(credentials) {
        if (!credentials?.username || !credentials?.password) {
          return null;
        }

        const user = await prisma.user.findFirst({
          where: {
            username: credentials.username as string,
            deletedAt: null,
            status: 1,
          },
          include: {
            userRoles: {
              include: { role: true },
            },
            userCampuses: {
              select: { campusId: true, campus: { select: { organizationId: true } } },
            },
            userOrganizations: {
              select: { organizationId: true, scopeRole: true },
            },
          },
        });

        if (!user) return null;

        const isValid = await compare(
          credentials.password as string,
          user.passwordHash
        );

        if (!isValid) return null;

        const roles = user.userRoles.map((ur) => ur.role.code);
        const scopeRoles = user.userOrganizations.map((uo) => uo.scopeRole);
        const orgScopeAll =
          roles.includes("super_admin") ||
          scopeRoles.some((r) => r === "hq_admin" || r === "hq_finance" || r === "hq_bd");
        // M3-A：财务专属身份（super_admin 兼任 OR HQ 财务）— 仅这两类可触发生成/核销/重置月结
        const isHqFinance =
          roles.includes("super_admin") || scopeRoles.includes("hq_finance");
        const userOrgIds = user.userOrganizations.map((uo) => uo.organizationId);
        const campusOrgIds = user.userCampuses
          .map((uc) => uc.campus?.organizationId)
          .filter((id): id is string => Boolean(id));
        const orgIds = Array.from(new Set([...userOrgIds, ...campusOrgIds]));

        return {
          id: user.id,
          name: user.nickname,
          email: user.email,
          image: user.avatar,
          roles,
          campusIds: user.userCampuses.map((uc) => uc.campusId),
          credentialVersion: user.credentialVersion,
          mustChangePassword: user.mustChangePassword,
          orgIds,
          orgScopeAll,
          scopeRoles,
          isHqFinance,
        };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        // 首次登录：从 authorize 返回值写入 token
        const u = user as Record<string, unknown>;
        token.id = user.id;
        token.roles = (u.roles as string[]) ?? [];
        token.campusIds = (u.campusIds as string[]) ?? [];
        token.credentialVersion = (u.credentialVersion as number) ?? 0;
        token.mustChangePassword = (u.mustChangePassword as boolean) ?? false;
        token.orgIds = (u.orgIds as string[]) ?? [];
        token.orgScopeAll = (u.orgScopeAll as boolean) ?? false;
        token.scopeRoles = (u.scopeRoles as string[]) ?? [];
        token.isHqFinance = (u.isHqFinance as boolean) ?? false;
        token.dbCheckedAt = Date.now();
      } else {
        const lastChecked = (token.dbCheckedAt as number) || 0;
        const now = Date.now();

        // 仅在超过间隔时查询 DB（避免每次请求都查）
        if (now - lastChecked > DB_CHECK_INTERVAL) {
          const dbUser = await prisma.user.findUnique({
            where: { id: token.id as string },
            select: {
              status: true,
              deletedAt: true,
              credentialVersion: true,
              userRoles: { include: { role: { select: { code: true } } } },
              userCampuses: { select: { campusId: true, campus: { select: { organizationId: true } } } },
              userOrganizations: { select: { organizationId: true, scopeRole: true } },
            },
          });
          if (!dbUser || dbUser.status !== 1 || dbUser.deletedAt) {
            token.disabled = true;
            return token;
          }
          // 凭证版本不一致（登录名/密码已被修改），强制重新登录
          if (dbUser.credentialVersion !== (token.credentialVersion as number)) {
            token.disabled = true;
            return token;
          }
          const roles = dbUser.userRoles.map((ur) => ur.role.code);
          const scopeRoles = dbUser.userOrganizations.map((uo) => uo.scopeRole);
          const userOrgIds = dbUser.userOrganizations.map((uo) => uo.organizationId);
          const campusOrgIds = dbUser.userCampuses
            .map((uc) => uc.campus?.organizationId)
            .filter((id): id is string => Boolean(id));
          token.roles = roles;
          token.campusIds = dbUser.userCampuses.map((uc) => uc.campusId);
          token.orgIds = Array.from(new Set([...userOrgIds, ...campusOrgIds]));
          token.orgScopeAll =
            roles.includes("super_admin") ||
            scopeRoles.some((r) => r === "hq_admin" || r === "hq_finance" || r === "hq_bd");
          token.scopeRoles = scopeRoles;
          token.isHqFinance =
            roles.includes("super_admin") || scopeRoles.includes("hq_finance");
          token.dbCheckedAt = now;
        }
      }
      return token;
    },
    async session({ session, token }) {
      // 用户已停用或删除，返回空 session 强制登出
      if (token.disabled) {
        return { user: undefined, expires: session.expires } as unknown as typeof session;
      }
      return {
        user: {
          id: (token.id as string) ?? "",
          name: session.user?.name ?? null,
          email: session.user?.email ?? null,
          image: session.user?.image ?? null,
          roles: (token.roles as string[]) ?? [],
          campusIds: (token.campusIds as string[]) ?? [],
          mustChangePassword: (token.mustChangePassword as boolean) ?? false,
          orgIds: (token.orgIds as string[]) ?? [],
          orgScopeAll: (token.orgScopeAll as boolean) ?? false,
          scopeRoles: (token.scopeRoles as string[]) ?? [],
          isHqFinance: (token.isHqFinance as boolean) ?? false,
        },
        expires: session.expires,
      };
    },
  },
  pages: {
    signIn: "/login",
  },
  session: {
    strategy: "jwt",
  },
});
