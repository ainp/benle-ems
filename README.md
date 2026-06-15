# EMS — 多校区教务管理系统

本乐戏剧教育内部 B2B 教务后台 + 家长/教师微信小程序。Next.js 15 + Prisma 6 + PostgreSQL 16，逆向旧系统（芋道 MySQL）重构，已生产上线（VPS + Caddy HTTPS，域名 `ems.ben-le.cn`）。

## 👉 新接手？从这里开始

**[`docs/PROJECT-OVERVIEW.md`](docs/PROJECT-OVERVIEW.md) — 项目总览 / 交接手册（统一入口）**

读完它即可掌握：技术栈、架构、80+ 数据模型、核心状态机（订单/支付/退费/转期）、权限与多租户、业务模块、数据迁移、部署运维、工程铁律、当前进度与待办、文档地图、接手第一周行动清单。

## 常用文档

| 我要… | 看 |
|---|---|
| 全局了解项目 | [`docs/PROJECT-OVERVIEW.md`](docs/PROJECT-OVERVIEW.md) |
| 搭本地环境 | [`docs/dev-setup.md`](docs/dev-setup.md) |
| 部署到生产 | [`docs/deploy-guide.md`](docs/deploy-guide.md) |
| 改订单/支付/退费（资金，慎重） | [`docs/order-operations-guide.md`](docs/order-operations-guide.md) |
| 查角色权限 | [`docs/role-permission-matrix.md`](docs/role-permission-matrix.md) |
| 看待完善/待迭代 | [`docs/pending-iterations-audit.md`](docs/pending-iterations-audit.md) |
| 避免踩坑（改动前必查） | [`tasks/lessons.md`](tasks/lessons.md) |
| AI 协作规范 / 技术铁律 | [`CLAUDE.md`](CLAUDE.md) · [`INSTRUCTIONS.md`](INSTRUCTIONS.md) |

## 快速启动（dev）

```bash
# 详见 docs/dev-setup.md
docker compose -f docker-compose.dev.yml up -d
# 访问 http://localhost:20300
# ⚠️ 改代码后必须重启容器重新构建：docker restart app-claude
```

> ⚠️ 关键纪律见 `PROJECT-OVERVIEW.md` §10：禁 `db:push`、改 schema 跑 `db:check-drift`、dev 改码必 restart、迁移代码改动全链重迁、RLS 排查用 superuser。
