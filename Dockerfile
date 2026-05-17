# ===== 方案 A：本地 native build，Docker 只做打包 =====
# 本地 Mac 上 npm run build（native 速度 ~30s），
# Docker 只负责安装 linux/amd64 的 runtime 依赖 + 打包镜像（~1min）
#
# 前提：构建前需要在本地执行：
#   npx prisma generate && npm run build
# deploy.sh 的 ssh-deploy 命令会自动处理

# ===== 阶段 1: 安装 linux/amd64 的 runtime 依赖 =====
FROM node:20.18-alpine AS deps
WORKDIR /app

COPY package.json package-lock.json ./
COPY prisma ./prisma/

# 切到淘宝 npm 镜像避免境外 registry.npmjs.org 在 docker 内 ECONNRESET（CN 网络）
# 仅影响 build 阶段下载，不影响运行时
RUN npm config set registry https://registry.npmmirror.com

# 只安装 production 依赖（含 prisma client 的 linux native binding）
RUN npm ci --omit=dev && npx prisma generate

# ===== 阶段 2: 运行镜像 =====
FROM node:20.18-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

# 安装 wget 用于健康检查
RUN apk add --no-cache wget

# 创建非 root 用户
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs

# 复制本地 build 产物（standalone 是纯 JS，跨平台兼容）
COPY public ./public
COPY .next/standalone ./
COPY .next/static ./.next/static
COPY prisma ./prisma

# 用 deps 的完整 production node_modules 直接替换 standalone 自带的简化版
# 原因：standalone 不含 prisma CLI / effect / c12 等"运行时不直接引用"的包，
#       但 db-reset / migrate deploy 需要 prisma CLI 全套依赖。
# deps 的 --omit=dev 已经是最小 production 集合，与 standalone 同构。
RUN rm -rf /app/node_modules
COPY --from=deps --chown=nextjs:nodejs /app/node_modules /app/node_modules
RUN chown -R nextjs:nodejs /app/prisma

USER nextjs
EXPOSE 3000

ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

CMD ["node", "server.js"]
