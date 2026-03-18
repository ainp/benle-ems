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
              select: { campusId: true },
            },
          },
        });

        if (!user) return null;

        const isValid = await compare(
          credentials.password as string,
          user.passwordHash
        );

        if (!isValid) return null;

        return {
          id: user.id,
          name: user.nickname,
          email: user.email,
          image: user.avatar,
          roles: user.userRoles.map((ur) => ur.role.code),
          campusIds: user.userCampuses.map((uc) => uc.campusId),
          credentialVersion: user.credentialVersion,
          mustChangePassword: user.mustChangePassword,
        };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        // 首次登录：从 authorize 返回值写入 token
        token.id = user.id;
        token.roles = (user as Record<string, unknown>).roles as string[] ?? [];
        token.campusIds = (user as Record<string, unknown>).campusIds as string[] ?? [];
        token.credentialVersion = (user as Record<string, unknown>).credentialVersion as number ?? 0;
        token.mustChangePassword = (user as Record<string, unknown>).mustChangePassword as boolean ?? false;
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
              userCampuses: { select: { campusId: true } },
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
          token.roles = dbUser.userRoles.map((ur) => ur.role.code);
          token.campusIds = dbUser.userCampuses.map((uc) => uc.campusId);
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
