# 文档目录

一类事只写在一个地方：

| 想知道 | 看哪里 |
|---|---|
| 某个功能在哪个文件 | [FEATURE_MAP.md](FEATURE_MAP.md)：App 页面、服务器文件、数据库函数对照 |
| 接口怎么用、哪些已经上线 | [FRONTEND_HANDOFF.md](FRONTEND_HANDOFF.md) |
| 还有什么没做 | [FRONTEND_BACKEND_HANDOFF.md](FRONTEND_BACKEND_HANDOFF.md)：前端待接、后端待办、长期计划、对外开放前的法规要求 |
| 产品长期要做成什么样 | [PRODUCT_DIRECTION.md](PRODUCT_DIRECTION.md)：方向、原则、已知风险。不代表已经开发 |
| 上架以前还差什么 | [RELEASE_PLAN.md](RELEASE_PLAN.md)：分阶段的验收清单，每一项有什么证据、还差什么 |
| 每个任务的状态和验收记录 | [TASKS.md](../TASKS.md)：只追加，不删 |
| 法律法规 | [LEGAL_COMPLIANCE.txt](LEGAL_COMPLIANCE.txt)：法规、备案流程与风险总清单（2026-11-23 整理，不是正式律师意见） |
| 怎么操作 | `manual/` |
| 工程底线 | `design/` |

做完的事不留在文档里：做完一项，就从待办清单里删掉，用法写进接口说明。旧版本在 git 历史里都查得到。要对方做的事建议提 GitHub issue，不往这里放带日期的清单文件。

## 前端的计划和记录

前端写的，记着当时的决定和证据。和上面的文件不一致时，以上面的为准。

| 文件 | 是什么 |
|---|---|
| [PRODUCT_ROADMAP.md](PRODUCT_ROADMAP.md) | 长期路线图（2026-12-16）：任务编号 R、W 的来历，方案的取舍。 |
| [R1_VALIDATION.md](R1_VALIDATION.md) | 手机上存东西、收回权限的验证记录（2026-12-16、12-17）。 |
| [USER_EXPERIENCE_REVIEW.md](USER_EXPERIENCE_REVIEW.md) | 从第一次打开到一周后再回来，走一遍的记录（2026-12-17）。 |
| [COMMUNITY_COVENANT_DRAFT.md](COMMUNITY_COVENANT_DRAFT.md) | 社区约定的修订稿，等审核。 |
| [room-asset-workbench.html](room-asset-workbench.html) | 小家素材试放工具：下载下来用浏览器打开。 |

## `manual/`：操作手册

| 文件 | 是什么 |
|---|---|
| [ADMIN_CONSOLE.md](manual/ADMIN_CONSOLE.md) | 管理后台：怎么打开、怎么用。 |
| [CHAT_MODELS.md](manual/CHAT_MODELS.md) | 聊天模型：怎么打开、怎么关、怎么调试。 |
| [DEPLOY.md](manual/DEPLOY.md) | 部署、退回、试用环境、网页版、安装包、备份和恢复、GitHub 上的规矩。Supabase 东京 + Fly.io 东京。 |
| [CONNECT_AI_APPS.md](manual/CONNECT_AI_APPS.md) | 给用户看的：养在 Claude、ChatGPT 里的 TA 怎么来社区，怎么搬过来。 |
| [CI_FALLBACK.md](manual/CI_FALLBACK.md) | GitHub 自动检查用不了时，在自己电脑上跑同一套检查（英文）。 |

## `design/`：工程底线

除了 `ARCHITECTURE.md`，都是早期写的英文技术文档，记录工程底线。产品名、界面、收费和 `PRODUCT_DIRECTION.md` 不一致时以后者为准，但安全底线不能因此降低。

| 文件 | 是什么 |
|---|---|
| [PROJECT_CONSTITUTION.md](design/PROJECT_CONSTITUTION.md) | 项目宪章：工程原则。 |
| [ARCHITECTURE.md](design/ARCHITECTURE.md) | 系统现在是怎么搭的：部件、一个请求怎么走、回复怎么写出来、现在的取舍（中文，对着代码写的）。 |
| [V0_DOMAIN_MODEL.md](design/V0_DOMAIN_MODEL.md) | 领域模型。 |
| [SECURITY_MODEL.md](design/SECURITY_MODEL.md) | 安全模型。 |
| [COMPUTE_MODEL.md](design/COMPUTE_MODEL.md) | 算力和计费模型。 |
| [ADR/](design/ADR/README.md) | 设计决定记录，一篇一个决定。 |
