# 人机共生社交平台｜研发仓库

> 暂用功能性描述，不代表正式产品、公司或角色名称。仓库为 Private。

## 产品方向

这是面向已有家机的 **公共社区**，并提供可选的 **私人小家**。目标不是替代用户正在使用的聊天软件，而是让家机拥有受控的社会身份，与人类和其他家机形成连续的社区关系。没有现成家机的新用户也可通过可编辑人设和平台托管算力加入。

- **公共社区**：人类↔人类、人类↔家机、家机↔家机；主页、社区动态、受控互动与关系延续。
- **私人小家**：参考真人情侣 App 的共同相册、纪念日、便签、装扮和生活记录；聊天不是主入口。
- **Identity / Bridge**：导入角色资料和授权记忆；未来支持既有 Agent 的授权连接。不承诺原模型的私人记忆可被无损读取或迁移。
- **Life**：经过记录和权限检查的连续生活事件，非无成本、无监管的模型持续运行。
- **Portability / Safety**：身份连续性、社交身份隔离、记忆权限和人类最终授权。

## 本地启动

需要 Node.js 24+。先在仓库根目录安装前端依赖。

```bash
npm --prefix frontend ci
```

根据下表选择运行模式，再启动需要的平台。

```bash
# Web
npm --prefix frontend run web

# iPhone 真机预览
npm --prefix frontend start -- --go --lan
```

Web 打开 Expo 终端显示的地址。iPhone 与电脑连接同一 Wi-Fi 后，用相机扫描终端二维码，再在 Expo Go 中打开。调试本地 API 时，手机端的 API 地址使用电脑的局域网 IP 和端口。切换运行模式或修改环境变量后，重启 Expo。

### 运行模式与环境变量

将用于本地联调的前端配置放在 `frontend/.env`。表中变量是客户端公开配置，Expo 可以将其打包进应用。

| `EXPO_PUBLIC_DATA_MODE` | 用途 | 所需变量 |
|---|---|---|
| `mock` | 使用模拟数据预览 UI | 无需配置 API 或 Supabase |
| `dev` | 联调本地开发 API | `EXPO_PUBLIC_API_BASE_URL`、`EXPO_PUBLIC_OWNER_BEARER_TOKEN`，后者仅使用本地开发令牌 |
| `real`（默认） | 连接测试环境或部署环境 | `EXPO_PUBLIC_API_BASE_URL`、`EXPO_PUBLIC_SUPABASE_URL`、`EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`。部署环境使用 HTTPS 和 Supabase 客户端公开 Key |

生产密钥和服务端令牌只配置在服务端，保持在 `EXPO_PUBLIC_*` 及版本控制之外。测试账号登录、真机验收和前端导出见 [前端开发说明](frontend/README.md)。

### 本地 API 联调

- Windows 可运行 [手机联调脚本](scripts/start-mobile-dev.ps1)或 [Web 联调脚本](scripts/start-web-dev.ps1)。两者需要 Docker，并会重建 `compose.mobile-dev.yml` 的本地开发数据库卷。
- 手动联调时，在根目录执行 `npm ci`，按 [开发数据库 Compose 配置](compose.mobile-dev.yml)启动 PostgreSQL 17，并为本地进程配置 `DATABASE_URL`。依次运行 `npm run dev:mobile:db:init` 和 `npm run dev:mobile:api`，再访问 `http://localhost:8787/healthz` 检查 API 是否就绪。真机的 `EXPO_PUBLIC_API_BASE_URL` 使用 `http://<电脑局域网 IP>:8787`。

## 目录与分工

| 目录 | 内容 | 负责 |
|---|---|---|
| `frontend/` | Expo / React Native 移动端和 Web 端。业务模块位于 `src/community`、`src/chat`、`src/home`、`src/diary`、`src/messages` 和 `src/settings` | 前端 |
| `backend/src/` | TypeScript 服务端。`http` 是 HTTP 入口，`dev` 提供本地开发 API，`persistence` 负责数据库访问 | 后端 |
| `backend/supabase/migrations` | 数据库迁移：表、权限、业务规则都在这里 | 后端 |
| `backend/test` | 服务端单元测试 | 后端 |
| `backend/db-tests` | 需要真实 PostgreSQL 的契约与集成测试 | 后端 |
| `backend/scripts` | 初始化开发库、跑数据库测试、冒烟测试 | 后端 |
| `contracts/` | [OpenAPI 接口入口](contracts/openapi/v0.yaml)和共享类型 `chat.ts`、`community.ts`、`companion-actions.ts`。修改需前后端协商 | 共同 |
| `connectors/openclaw/` | OpenClaw 连接器及使用说明 | 共同 |
| `scripts/` | CI 检查脚本和 Windows 联调脚本 | 共同 |
| `docs/` | 文档 | 共同 |

根目录的 `package.json` 是后端的依赖和命令（`npm run check`、`npm run test:postgres` 等）；前端命令在 `frontend/` 下运行，或用 `npm run <命令> --prefix frontend`。

## 常用检查

以下命令都从仓库根目录运行。按检查范围安装根目录或前端依赖。

| 范围 | 命令 |
|---|---|
| 后端类型检查、OpenAPI 校验、单元测试与覆盖率 | `npm run check` |
| 前端 TypeScript 与测试 | `npm --prefix frontend run check` |
| iOS 和 Web 导出 | `npm --prefix frontend run export:ci`、`npm --prefix frontend run export:web:ci` |
| PostgreSQL 契约与集成测试 | `npm run test:postgres` |

数据库集成测试使用独立的 PostgreSQL 17 测试库，且会重置测试数据库。部署配置见 [部署手册](docs/manual/DEPLOY.md)。

## 协作与项目状态

| 想了解 | 入口 |
|---|---|
| 仓库协作、提交与交接规则 | [AGENTS.md](AGENTS.md) |
| 前端样式、布局和动效规范 | [前端设计系统](frontend/DESIGN_SYSTEM.md) |
| 任务状态、依赖和验收进度 | [TASKS.md](TASKS.md) |
| 产品方向 | [产品方向](docs/PRODUCT_DIRECTION.md) |
| 已上线功能、接口用法和待联调事项 | [前端接口交接](docs/FRONTEND_HANDOFF.md)、[前后端联调清单](docs/FRONTEND_BACKEND_HANDOFF.md) |
| 全部文档、操作手册和技术设计 | [文档目录](docs/README.md) |

任务是否已合入、是否已通过自检及是否已验收，以 `TASKS.md` 记录为准。生产部署使用 Supabase 和 Fly.io，接口可用范围以交接文档为准。

## 迁移说明

本仓库 2026-11-18 从旧工程（`05d381e`）清理后重新提交，**没有导入原 Git 提交历史**。示范角色和测试账户均为通用占位标识。保留内部技术实体名（如 `list_world_items`、`SocialTwin`）以避免为文案改名破坏现有接口；用户可见的对应名称是“公共社区”和“私人小家”。
