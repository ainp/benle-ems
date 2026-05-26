import type { NextConfig } from "next";
import { dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));

const nextConfig: NextConfig = {
  output: "standalone",
  // 修复 standalone 产物路径（避免 workspace root 推断错误）
  outputFileTracingRoot: __dirname,
  // dev Docker 容器内存小（Docker Desktop 3.8G 多容器分摊），build 阶段 tsc 子进程易 OOM
  // 主机已用 npx tsc --noEmit 验证类型；prod 不设此变量
  typescript: {
    ignoreBuildErrors: process.env.SKIP_TYPECHECK === "true",
  },
  serverExternalPackages: [
    "@prisma/client",
    // BullMQ 依赖 Node 内置 child_process/net/worker_threads，必须 external
    "bullmq",
    "ioredis",
    // Bull Board sidecar 链路
    "express",
    "@bull-board/api",
    "@bull-board/express",
    // 七牛 SDK 通过 catalog→data-export 链被 instrumentation server build 拉入，
    // 其 form-up 子链路 require 'fs'/'stream'/'zlib'，必须 external 否则报 Module not found
    "qiniu",
  ],

  // serverExternalPackages 对 Server Components 生效，但 instrumentation.ts
  // 走的是 webpack server build；用函数式 externals 兼容 Next.js 默认 externals 类型
  webpack: (config, { isServer, nextRuntime }) => {
    if (isServer) {
      const EXTERNAL_PATTERN = /^(bullmq|ioredis|express|@bull-board\/.+|qiniu)(\/.*)?$/;
      const ourExternal = (
        { request }: { request?: string },
        callback: (err?: Error | null, result?: string) => void,
      ) => {
        if (request && EXTERNAL_PATTERN.test(request)) {
          return callback(null, "commonjs " + request);
        }
        callback();
      };
      const orig = config.externals;
      if (Array.isArray(orig)) {
        config.externals = [ourExternal, ...orig];
      } else if (orig) {
        config.externals = [ourExternal, orig];
      } else {
        config.externals = [ourExternal];
      }
    }

    // ── M2.6：edge 编译链兜底 node 内置模块 ──────────────────────────────────
    // middleware.ts 存在 → Next 对 instrumentation.ts 也做 edge build；其
    // register() 动态 import('./lib/jobs') 虽被 NEXT_RUNTIME!=='nodejs' 守卫，但 webpack
    // 仍会为 edge 编译该 chunk。链路 jobs→data-export→prisma→prisma-rls-context 引入
    // async_hooks（RLS 上下文 ALS），edge 不提供该模块解析 → 构建报错。
    // jobs 链仅在 nodejs runtime 运行，edge 永不加载该 chunk，故 edge 下 stub 成空模块即可
    // 满足构建期解析、运行期零影响。仅作用于 edge，不改 nodejs server build（prod 运行不受影响）。
    if (nextRuntime === "edge") {
      config.resolve = config.resolve || {};
      config.resolve.fallback = {
        ...(config.resolve.fallback || {}),
        async_hooks: false,
        "node:async_hooks": false,
      };
    }
    return config;
  },

  // 安全 & 压缩
  poweredByHeader: false,
  compress: true,

  // 安全响应头
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:",
              "worker-src 'self' blob:",
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: blob: https://*.clouddn.com https://*.qiniucdn.com https://*.qnssl.com https://*.ben-le.cn https://mp.weixin.qq.com",
              "media-src 'self' blob: https://*.clouddn.com https://*.qiniucdn.com https://*.qnssl.com https://*.ben-le.cn",
              "connect-src 'self' https://up-z2.qiniup.com blob:",
              "font-src 'self' data:",
              "frame-ancestors 'none'",
            ].join("; "),
          },
        ],
      },
    ];
  },

  // 图片优化 — 七牛云 CDN（HTTPS only）
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**.clouddn.com",
      },
      {
        protocol: "https",
        hostname: "*.qiniucdn.com",
      },
      {
        protocol: "https",
        hostname: "*.qnssl.com",
      },
      {
        protocol: "https",
        hostname: "*.ben-le.cn",
      },
    ],
  },
};

export default nextConfig;
