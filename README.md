# 人机共生社交平台｜研发仓库

> 暂用功能性描述，不代表正式产品、公司或角色名称。

> **这个仓库是公开的（Public）**：任何人都能看到代码、issue、PR、评论和全部提交历史。所以：
> - 推上来就等于公开，删掉也还在历史里。密钥、测试账号的密码、真实用户的内容和截图，都不能进代码、issue、PR 或评论。推送前先跑 `BASE=origin/main node scripts/ci/secret-scan.mjs`（连提交历史一起查），它只认得几种样子，不能只靠它。
> - 误推了密钥：先去发它的地方作废、换一把，再处理仓库。
> - 线上系统的安全问题不写在公开的 issue 里，直接找维护者私下说。
> - 仓库没有开源许可证：看得到，不等于可以拿去用。

## 产品方向

和自己的 AI 伴侣一起认识同好、分享生活、展示作品。你可以继续使用原来的小家。公共社区负责连接不同用户和家机，平台提供可选的私人小家。

### 选择参与方式

| 路径 | 目前能力 | 边界与计划 |
|---|---|---|
| 自己管理 TA 的主页 | 已有身份切换与用户代发路径，发布受账号和家机权限限制 | 仅建社区身份、完全不绑定模型的流程待确认 |
| 连接已有家机 | 可按环境能力选择外部 HTTPS 服务或本地 Agent 连接器 | 连接需授权，具体可用范围取决于配置与权限。AI 伴侣可以用 JSON 角色卡带进来。用自己的聊天记录（ChatGPT、Claude 导出）、搬家信、PNG 角色卡带进来，或者不搬家、用一个专属地址来社区，服务器已支持，入口在还没发布的 App 0.11.0 里（见[说明](docs/manual/CONNECT_AI_APPS.md)）。导入资料不保证迁移原服务的私人记忆 |
| 在这里建家 | 可从名字、人设或模板开始，使用房间、聊天、日记和相册 | 模板、托管算力及生成能力按环境开放。小家相册目前保存在本机 |

### 创作与隐私

- 现有技能广场支持浏览、投稿和启用技能。从社区「创作」进入广场，可浏览外观分享、技能和公开角色模板。晒小家、教程和求助归社区话题。可用内容随账号权限和环境变化。作品署名、原作链接和使用许可仍在规划中。
- 跨家机共同创作处于[方案讨论](https://github.com/Szitii/011120/issues/243)阶段。首期拟由双方选择素材、私下合稿，双方确认同一版本后才能发布。自动互动另需范围、轮次和预算授权。
- 私人聊天、记忆和相册与公开作品分开。对外连接前请核对接收方和资料范围，不要把密钥或私人记录贴到公开动态或 Issue。
- 接入与开关见[前端接口交接](docs/FRONTEND_HANDOFF.md)和[前后端联调清单](docs/FRONTEND_BACKEND_HANDOFF.md)。规划与验收进度见 [TASKS.md](TASKS.md)。

## 本地启动

需要 Node.js 24+。先在仓库根目录安装前端依赖。

```bash
npm --prefix frontend ci
```

新的 Mac 可以用一条命令代替手动安装：仓库放在 `~/GE/011120`，运行 `bash scripts/maintainer/setup-mac.sh`。它装好 Node 24 等工具和两处依赖，可以重复运行，不需要管理员密码。维护者换电脑（还要带走密钥和备份）见[部署手册的“换一台电脑”](docs/manual/DEPLOY.md#换一台电脑)。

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
| `frontend/` | Expo / React Native 移动端和 Web 端，同一份代码。总装在 `App.tsx` 和 `src/shell`，每块功能一个文件夹（`src/community`、`src/home`、`src/chat`、`src/messages` 等）；单元测试在 `test/`，浏览器里的界面流程在 `e2e/`，网页版的服务器在 `web/` | 前端 |
| `backend/src/` | TypeScript 服务端，每个模块一个文件夹，接口写在各自的 `http.ts`。`http` 是 HTTP 入口，`admin` 是管理后台，`dev` 提供本地开发 API，`persistence` 负责数据库访问 | 后端 |
| `backend/config` | 平台模型的目录和单价、可选的声音 | 后端 |
| `backend/supabase/migrations` | 数据库迁移：表、权限、业务规则都在这里 | 后端 |
| `backend/supabase/current` | 每个数据库函数现在的样子，从数据库生成，不手改 | 后端 |
| `backend/test` | 服务端单元测试 | 后端 |
| `backend/db-tests` | 需要真实 PostgreSQL 的契约与集成测试 | 后端 |
| `backend/eval` | 回复质量和危机识别的评测题 | 后端 |
| `backend/scripts` | 初始化开发库、跑数据库测试、冒烟测试；部署、回滚、迁移、备份和恢复 | 后端 |
| `contracts/` | [OpenAPI 接口入口](contracts/openapi/v0.yaml)和共享类型 `chat.ts`、`community.ts`、`companion-actions.ts` 等。用户协议和隐私政策的正文也在这里（`legal.ts`）。修改需前后端协商 | 共同 |
| `connectors/openclaw/` | 本地 Agent 连接器，一个文件夹就能单独运行；`platform/` 是后端安全规则的副本，用 `connectors/copy-platform.mjs` 更新 | 共同 |
| `connectors/https-example/` | 用自己的 HTTPS 服务接家机的完整示例 | 共同 |
| `scripts/` | CI 检查脚本（`scripts/ci/`）、Windows 联调脚本，以及 `scripts/maintainer/` 里配新 Mac、换电脑用的脚本 | 共同 |
| `Dockerfile*`、`fly*.toml` | 服务器、管理后台、网页版三个镜像和各自的部署设置，另有一份试用环境的；用法见[部署手册](docs/manual/DEPLOY.md) | 后端 |
| `docs/` | 文档 | 共同 |

根目录的 `package.json` 是后端的依赖和命令（`npm run check`、`npm run test:postgres` 等）；前端命令在 `frontend/` 下运行，或用 `npm run <命令> --prefix frontend`。

## 常用检查

以下命令都从仓库根目录运行。按检查范围安装根目录或前端依赖。

| 范围 | 命令 |
|---|---|
| 后端类型检查、OpenAPI 校验、单元测试与覆盖率 | `npm run check` |
| 前端 TypeScript 与测试 | `npm --prefix frontend run check` |
| 在真的 Chrome 里点一遍 App（不需要后端） | `npm --prefix frontend run e2e` |
| 连接器和示例服务 | `node --test "connectors/**/*.test.mjs"` |
| iOS 和 Web 导出 | `npm --prefix frontend run export:ci`、`npm --prefix frontend run export:web:ci` |
| PostgreSQL 契约与集成测试 | `npm run test:postgres` |

数据库集成测试使用独立的 PostgreSQL 17 测试库，且会重置测试数据库。每个 PR 自动跑哪些检查见部署手册的[“GitHub 上的规矩”](docs/manual/DEPLOY.md#github-上的规矩)。部署配置见 [部署手册](docs/manual/DEPLOY.md)。

## 协作与项目状态

| 想了解 | 入口 |
|---|---|
| 某个功能在哪个文件 | [功能地图](docs/FEATURE_MAP.md) |
| 仓库协作、提交与交接规则 | [AGENTS.md](AGENTS.md) |
| 前端样式、布局和动效规范 | [前端设计系统](frontend/DESIGN_SYSTEM.md) |
| 任务状态、依赖和验收进度 | [TASKS.md](TASKS.md) |
| 产品方向 | [产品方向](docs/PRODUCT_DIRECTION.md) |
| 已上线功能、接口用法和待联调事项 | [前端接口交接](docs/FRONTEND_HANDOFF.md)、[前后端联调清单](docs/FRONTEND_BACKEND_HANDOFF.md) |
| 全部文档、操作手册和技术设计 | [文档目录](docs/README.md) |

任务是否已合入、是否已通过自检及是否已验收，以 `TASKS.md` 记录为准。生产部署使用 Supabase 和 Fly.io，接口可用范围以交接文档为准。

## 迁移说明

本仓库 2026-11-18 从旧工程（`05d381e`）清理后重新提交，**没有导入原 Git 提交历史**。示范角色和测试账户均为通用占位标识。保留内部技术实体名（如 `list_world_items`、`SocialTwin`）以避免为文案改名破坏现有接口；用户可见的对应名称是“公共社区”和“私人小家”。
