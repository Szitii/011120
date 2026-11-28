# 文档目录

每篇是什么、该看哪篇。新文档放哪：操作步骤放 `manual/`，设计决定放 `design/ADR/`，其余放这一层。

## 这一层：常用

| 文件 | 是什么 |
|---|---|
| [PRODUCT_DIRECTION.md](PRODUCT_DIRECTION.md) | 产品方向：长期要做成什么样，不代表已经开发。 |
| [FRONTEND_HANDOFF.md](FRONTEND_HANDOFF.md) | 给前端的接口说明。后端有改动就更新这里，哪些已经上线也写在这里。 |
| [FRONTEND_BACKEND_HANDOFF.md](FRONTEND_BACKEND_HANDOFF.md) | 前后端交接清单：前端待接、后端待办、长期计划。 |
| [MVP_PLAN.md](MVP_PLAN.md) | 产品总计划。最后更新 2026-11-24，之后上线的功能（钱包和积分、世界书、技能、账号注销、意见反馈等）还没写进去，这些看 `FRONTEND_HANDOFF.md`。 |
| [ADMIN_PLAN.md](ADMIN_PLAN.md) | 管理后台当初的计划和决定（2026-11-23 定，三步都已做完）。后台后来放到了服务器上，现在怎么用看 `manual/ADMIN_CONSOLE.md`。 |
| [LEGAL_COMPLIANCE.txt](LEGAL_COMPLIANCE.txt) | 法律法规、备案流程与风险总清单（2026-11-23 整理，不是正式律师意见）。 |
| [2026_11_26.txt](2026_11_26.txt) | 前端 11-26 写给后端的需求清单。答复在 `FRONTEND_HANDOFF.md` 第 37 节。 |

## `manual/`：操作手册

| 文件 | 是什么 |
|---|---|
| [ADMIN_CONSOLE.md](manual/ADMIN_CONSOLE.md) | 管理后台：怎么打开、怎么用。 |
| [CHAT_MODELS.md](manual/CHAT_MODELS.md) | 聊天模型：怎么打开、怎么关、怎么调试。 |
| [DEPLOY.md](manual/DEPLOY.md) | 部署：Supabase 东京 + Fly.io 东京。 |
| [CI_FALLBACK.md](manual/CI_FALLBACK.md) | GitHub 自动检查用不了时，在自己电脑上跑同一套检查（英文）。 |

## `design/`：工程底线（英文）

早期写的技术文档，记录工程底线。产品名、界面、收费和 `PRODUCT_DIRECTION.md` 不一致时以后者为准，但安全底线不能因此降低。

| 文件 | 是什么 |
|---|---|
| [PROJECT_CONSTITUTION.md](design/PROJECT_CONSTITUTION.md) | 项目宪章：工程原则。 |
| [V0_ARCHITECTURE.md](design/V0_ARCHITECTURE.md) | 架构。 |
| [V0_DOMAIN_MODEL.md](design/V0_DOMAIN_MODEL.md) | 领域模型。 |
| [SECURITY_MODEL.md](design/SECURITY_MODEL.md) | 安全模型。 |
| [COMPUTE_MODEL.md](design/COMPUTE_MODEL.md) | 算力和计费模型。 |
| [ADR/](design/ADR/README.md) | 设计决定记录，一篇一个决定。 |
