# 给 AI 助手的规则

## 通用

1. **先找代码**：查 [功能地图](./docs/FEATURE_MAP.md)，整体结构看 [ARCHITECTURE.md](./docs/design/ARCHITECTURE.md)。加、删功能或搬文件，在同一次提交里改功能地图对应的行。
2. **最小改动**：先并行核对相关代码和接口，找到根因再改。先理顺数据和状态，不靠特判打补丁。所改文件里过时的分支和死代码顺手删掉，不扩大重构。说明写短。
3. **仓库是公开的**：不读、不发 `.env`、生产密钥、真实用户数据。密钥、测试账号密码、用户内容、线上系统的弱点，不进代码、提交、issue、PR。
4. **线上**：没有明确要求，不部署、不碰线上数据库。部署照 [DEPLOY.md](./docs/manual/DEPLOY.md)。
5. **用户数据由人决定**：不新增自动删除、清空或停用用户数据的程序。只标记、列出，由有权限的人在管理后台操作。
6. **测试**：逻辑、状态同步、编解码、数据迁移、反复出现的问题，用单元测试或属性测试锁住。只动排版和视觉的，由人在真机上看。

## 改了什么，跑什么

在仓库根目录运行：

| 改了 | 运行 |
|---|---|
| App | `npm run check --prefix frontend` |
| App 的文字、入口、流程 | 同时更新 `frontend/e2e/`，再跑 `npm run e2e --prefix frontend` |
| 后端 | `npm run check` |
| `contracts/` | 上面 App 和后端的两条 |
| 迁移、数据库函数 | `npm run test:postgres`；再换一个空库，跑 `npm run dev:mobile:db:init` 和 `bash scripts/ci/mobile-dev-gates.sh`；提交后跑 `bash scripts/ci/upgrade-path.sh`（线上那一版能不能升级） |
| `connectors/` | `npm run check` 和 `node --test "connectors/**/*.test.mjs"` |

数据库测试只用空的、可以丢弃的 PostgreSQL 17，绝不指向线上。环境变量照 `.github/workflows/ci.yml` 的 `postgres-contract`。`test:postgres` 和 `upgrade-path.sh` 每次都要全新的服务器。

## Frontend & Aesthetic Rules (Expo / React Native)

> **强制前置约束**：所有前端 UI、样式、动效与交互改动前，必须先阅读并严格遵守 [frontend/DESIGN_SYSTEM.md](./frontend/DESIGN_SYSTEM.md)。

1. **技术栈与工程规范**
   - 框架：Expo + React Native (TypeScript)，前端代码位于 `frontend/` 目录。
   - 样式：复用 `SkinProvider` / `skinTokens` / `layoutTokens`，严禁硬编码任意色值或魔术数字。
   - 布局：正确处理 iOS `SafeAreaView`、刘海屏与底部 Home Indicator；保护现有 4-Tab 架构、返回栈及 AsyncStorage / FileSystem 数据结构。
2. **视觉与交互红线**
   - 保持 Liquid Glass & Air Flow 低饱和高级灰调与 60fps 流畅度，尊重 `useReducedMotion()`。
   - 严禁使用原生 `ActivityIndicator` 与 `Alert.alert`；面向用户文案统一使用「用户」替代「主人」。
3. **像素房间排错规范**
   - 小家像素小人渲染保持 `renderActor` + 预挂载叠层 `SpriteFrames` + `transition={0}`，禁止在房间画布上添加柔雾/视差或用 `Animated.View` 包裹多帧图。
4. **工程执行铁律**
   - **100x 极致提速**：并行核对相关代码与契约，定位根因和最小改动面，避免盲试与冗长说明。改后立即在 `frontend/` 运行 `npx tsc --noEmit`、`npm test`。
   - **Linus 原则**：先理顺数据结构与状态模型，消除特判补丁；保护已验收的交互、导航返回栈与本地存储结构。
   - **奥卡姆剃刀**：直接解决问题，优先删掉过时状态或分支。清理改动文件内的明显死代码，控制重构范围。
   - **务实测试**：纯排版与视觉微调交由真机目视验收。纯逻辑、状态同步、编解码、迁移及反复复发的缺陷，用轻量单元测试或属性测试锁定不变量。
5. **协作与提交规范**
   - 禁止读取、附加或发送 `.env`、生产密钥与真实用户数据。
   - 每次改动文件后，在回复末尾附上统一交接署名（`[Agent | YYYY-MM-DD HH:MM] 改动: <文件清单> | 检查: <校验结果>`）；提交 Git Commit 时附 `Co-authored-by:`。

另外几条，测试会拦或者改错了会丢数据：

- 小家房间的 5 个文件（`src/components/PearlInteractiveRoom.tsx` 和 `src/room/` 的 `geometry`、`pathfinding`、`roomEngine`、`roomSlots`）由测试锁定内容。没有明确要求，不改它们，也不改测试里的校验值。
- `Pressable` 从 `src/components/TouchTarget.tsx` 导入，不从 `react-native` 导入；不用 `setInterval`，用 `src/state/polling.ts` 的 `poll`。
- 新的本机存储 key 用 `companion:`、`cw:`、`chat:`、`dm:`、`community:` 或 `home:` 开头，并在 `src/auth/account-data.ts` 决定退出登录时清不清。

## 后端

1. **规则写在哪**：权限、额度、扣费、轮到谁回复，只写在数据库函数里，TypeScript 不另写一份。模型单价在 `backend/config/chat-models.json`。
2. **迁移**
   - 在线上跑过的不能改、不能删，要改就写新的。改函数从 `backend/supabase/current/` 里它现在的定义抄起。改完在执行过全部迁移的一次性库上运行 `npm run db:functions`，把更新的文件一起提交；评审看那里的改动。
   - 一个文件一个事务，`commit;` 前写 `insert into companion_private.schema_migrations(name) values ('<文件名，不带 .sql>');`，缺了部署会停。
   - 旧服务器会在新结构上再跑一会儿：不能删改它还在用的函数和列。要删，分两次部署。
   - 给函数加参数：在同一个迁移里先 `drop function` 再建，新参数放最后、带默认值。服务器直接调用的函数写在 `public`，只 `grant execute` 给 `companion_api`；管理后台的写在 `companion_admin`，授权给 `companion_admin`、`companion_support`；`companion_private` 里的内部函数不授权。`authenticated`、`anon` 一个都不给（图片存储规则用的 `media_*` 除外），`security-contract.sql` 会逐个查。`backend/db-tests/isolation-runtime.ts` 会拿别人的编号去调每个新函数；参数名它不认识就停，把这个参数是谁的东西写进去。
   - 查询里每一行都要调用的函数用 `plpgsql` 写，并写上 `cost`（见迁移 0150）；重建时两样都要带上，不然信息流会慢几倍到几百倍。
   - 函数里锁用户或家机那一行，用 `for no key update`，不用 `for update`：后者会和正在存的消息互相等。几样都要锁时，先账号、再家机、再 Agent 密钥、再聊天。
   - 函数不能用到更后面的迁移才有的函数：旧服务器在两个迁移之间照样在跑，`upgrade-path.sh` 会拦。
   - 函数报错要写 `errcode`，对应关系在 `backend/src/persistence/postgres/types.ts`。不写就是 `P0001`，App 收到 404。
   - 存用户数据的新表，用 `on delete cascade` 的外键挂到 `public.owners` 或 `public.companions`，注销清理会自动带上；挂不上的，在 `account_purge_step` 里处理。`backend/db-tests/purge-runtime.ts` 会查。
3. **接口**：`contracts/` 是前后端共用的，修改先和对方商量，并同时更新类型、OpenAPI 和 [FRONTEND_HANDOFF.md](./docs/FRONTEND_HANDOFF.md)。`mobile-dev-gates.sh` 会拿数据库测试里的真实回答对 OpenAPI，多一个、少一个字段都会停。
4. **协议和隐私政策**：收集什么、存在哪、发给谁、留多久变了，要改 `contracts/legal.ts` 的正文、版本和日期，再复制到 `frontend/src/settings/legal-documents.ts`。版本加一，所有用户都要重新同意，改之前先问。
5. **安全规则副本**：改了 `backend/src/chat/safety.ts` 或它引用的文件，运行 `node connectors/copy-platform.mjs`。
6. **依赖**：根目录的运行时依赖由测试锁定，不随意增加。

## 提交

1. 走分支和 PR，按模板写。要上线的改动，版本号加一号，改法见 [DEPLOY.md](./docs/manual/DEPLOY.md) 的“版本号”。
2. 提交附 `Co-authored-by:`。改过文件的回复，末尾写：`[Agent | YYYY-MM-DD HH:MM] 改动: <文件清单> | 检查: <校验结果>`。
3. 文档一类事只写在一个地方，做完的从待办里删掉。例外：`TASKS.md` 只追加和改状态，不删历史。
