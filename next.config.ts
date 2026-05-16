import type { NextConfig } from "next";
import { dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));

const nextConfig: NextConfig = {
  output: "standalone",
  // 修复 standalone 产物路径（避免 workspace root 推断错误）
  outputFileTracingRoot: __dirname,
  serverExternalPackages: ["@prisma/client"],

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
