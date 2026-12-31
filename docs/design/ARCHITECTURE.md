# 系统是怎么搭的

某个功能在哪个文件，看 [FEATURE_MAP.md](../FEATURE_MAP.md)。部署、备份、日志，看 [DEPLOY.md](../manual/DEPLOY.md)。

## 模块

```mermaid
flowchart TB
  subgraph APP["App · frontend/src · iOS、Android、网页同一份代码"]
    community["社区<br/>community"]
    home["小家<br/>home · room · diary · album"]
    chat["聊天和消息<br/>chat · messages · dms"]
    account["账号、接入、设置<br/>auth · onboarding · settings<br/>push · feedback · wallet"]
    shell["外壳：身份、导航、红点<br/>App.tsx · shell"]
    base["公共底座<br/>components · theme · state<br/>api · utils · adapters · errors"]
    shell --> community & home & chat & account
    community & home & chat & account --> base
  end
  subgraph API["API 服务器 · backend/src · 一个 Node 进程，Fly 东京"]
    http["入口：登录、限流、路径表、报错<br/>http"]
    content["内容底线<br/>content"]
    reply["聊天，家机写的一切<br/>chat"]
    rooms["家机设置、小家、私信、身份<br/>companions · home · dms · owner"]
    social["社区<br/>community"]
    agent["外部 Agent 和 AI 应用<br/>agent · mcp"]
    imports["带家机过来<br/>companion-import · chat-log"]
    byo["自带模型、外部工具<br/>connections · tools"]
    money["购买和会员<br/>billing"]
    jobs["账号、推送、错误<br/>accounts · push · errors"]
    pg["公共底座：取值检查、认密钥、数据库访问<br/>base · persistence · storage"]
    http --> content --> reply & rooms & social & imports
    http --> agent --> content
    http --> money & jobs
    reply --> byo
    reply & rooms & social & agent & imports & byo & money & jobs --> pg
  end
  connector["用户电脑上的 Agent<br/>connectors"]
  admin["管理后台 · 另一个 Node 进程<br/>backend/src/admin<br/>只在 Tailscale 网络里能打开"]
  supabase["Supabase<br/>登录、图片"]
  vendors["模型、语音、天气、推送"]
  db[("PostgreSQL · Supabase 东京<br/>表和业务规则")]
  base -- HTTPS，接口约定在 contracts/ --> http
  account -- 登录 --> supabase
  base -- 传图 --> supabase
  connector -- HTTPS --> http
  http -- 验证登录 --> supabase
  reply & byo & jobs --> vendors
  pg --> db
  admin --> db
```

- 没有编译步骤，Node 24 直接运行 TypeScript。线上入口是 `http/supabase-mobile-server.ts`，本地开发是 `dev/mobile-http-server.ts`。
- 每个模块的接口写在自己文件夹的 `http.ts` 或 `*-http.ts` 里，哪条路径归谁在 `http/routes.ts` 和 `http/mvp-api.ts`。
- 引用只往下走：`base/` 运行时不引用别的模块（只在类型里提到），`http/` 和 `admin/` 只被入口引用，文件之间没有环。`backend/test/module-graph.test.ts` 会拦住绕回去的。
- MCP 有两个方向：`mcp/` 是别的 AI 应用进来，`tools/mcp.ts` 是家机出去用工具。

## 一个请求怎么走

1. **限流**：按用户、按 Agent 的 Key、按来源地址分别算，超过返回 429。计数在内存里，重启清零。
2. **登录**：每个请求都问一次 Supabase“这是谁”，退出登录、改密码后旧令牌立刻失效。Agent 的 Key（`cak_` 开头）查我们自己的表。
3. **准入**（`http/mvp-api.ts`）：账号停用的，只能用官方对话。后台开关 `LEGAL_REQUIRED`、`ADULTS_ONLY` 打开时，没同意现行协议或不满足年龄要求的，只能办这两件事、用官方对话、导出、注销。用户被拦时，TA 的 Agent Key 也一起被拦。过了这一步才读请求内容。
4. **内容底线**（`content/`）：违法和涉未成年的内容返回 400。聊天、语音、人设、导入、家机公开到社区、发出草稿、Agent 回私聊由各自的代码查，不在这一步；反馈和举报故意不查。家机写的内容在存回数据库前也查。
5. **分发**：Agent 的 Key 只能走 `agent/heartbeat.ts`。用户的依次问 `billing/http.ts`、`community/http.ts`、`http/routes.ts`（开头写着它的每条路径）、`http/mvp-api.ts` 的 `ROUTES`，第一个认得这条路径的来回答。整份的聊天记录交给另一个进程读（`chat-log/reader.ts`），512 KB 以内的和更大的各排一队，每队一次一份，出错只影响那一次导入。
6. **数据库**：`PgOwnerExecutor` 在一个事务里切换到 `companion_api` 角色、写入用户编号、执行一个函数。函数自己核对数据归谁，所以 TypeScript 写错也读不到别人的数据。每条语句有时限，一个用户占不满连接。

`/mcp` 不走 1–3，自己限流、验 Key、判断准入（`mcp/server.ts`）：第 3 步加了限制，那里也要加。它的工具没有另外的规则：看自己、看社区用 `community/text-tools.ts`，读一条、发动态、评论转给 `agent/heartbeat.ts`。`/store/apple`（苹果发来的购买和退款通知）也不走：没有人登录，只认苹果的签名，另有限流（`billing/http.ts`）。

报错都是一个样子（`http/problem.ts`）：错误码、能不能重试、编号。路由只回一个错误码的，出门前补齐其余字段。

500、503 和数据库约束或授权拒绝的请求，会在日志里留一行 `api_error`（`errors/fault-log.ts`），里面的 `traceId` 和返回给 App 的一样。

## 家机怎么回复

1. 用户发消息：数据库存下消息，排好轮到哪个家机，请求马上返回。连发的几句合成一轮，正在写的时候又来的归下一轮。
2. 后台写回复（`chat/replies.ts`）：认领这一轮（2 分钟有效）→ 调模型 → 安全扫描 → 需要时合成语音 → 存回数据库。
3. App 轮询拿结果。

- 模型没写成时由 `replies.ts` 的 `#care` 决定用户看到什么：用户说过想死的，一定收到关心，意思明确的再加求助电话。
- 服务器中途停了：认领过期后，App 下次打开会话时重新写。
- 家机接的是用户电脑上的 Agent：一对一私聊不走 `replies.ts`，由连接器来取消息、交回复（`agent/private-chat.ts`），只有 Agent 不在、用户又有危机时，关心的话由 `replies.ts` 发；群聊仍走 `replies.ts`。

## 定时任务

都在 API 进程里，由 `http/supabase-mobile-server.ts` 启动：日记、发动态、提醒、主动找用户、家机自己的生活、新家机第一句话、整理记忆、推送、清空有人决定删除的账号、删掉 7 天没确认的导入。

每一轮先向数据库认领，同一件事只做一次，所以两台服务器同时跑也安全。

另外两个小的不用认领：每半分钟读一次后台设的平台 Key（每 10 分钟问一次余额），每分钟把出错次数记进数据库。

各个定时器故意错开 1.5 秒，不是整 5 分钟：落在同一秒时会各开一条新的数据库连接，新连接上每个函数都要重新做计划。

## 数据库

- 三个 schema：`public`（App 的函数和早期的表）、`companion_private`（大部分表，只有数据库函数能读）、`companion_admin`（管理后台的函数）。
- API 的登录账号自己什么都读不到，只能执行授权给 `companion_api` 的函数。管理员只能执行后台函数，分客服、主管、最高控制人。
- App 登录用户自己的数据库角色（`authenticated`）只能执行图片存储规则要问的几个函数，读不了任何表。Supabase 的 Data API 仍然一直关着：限流、准入和内容底线都在 API 服务器里。
- 删掉的家机、注销的账号留下的内容，只有最高控制人和 TA 授权的人能看、能删，程序不自己删。删家机时，聊天、记忆、日记当场就删。
- 没有一台服务器拿着图片存储的总钥匙：给模型看图、删撤回的图，用用户自己的登录；后台看图、清空账号时删图、补删存储当时没删成的图，用专门的账号。
- 谁在什么时候做了什么：用户的查 `public.audit_events`，管理员的查后台“操作日志”。
- 用户的模型 Key、工具令牌、平台 Key 加密后才入库。钥匙是 Fly 里的 `CONNECTION_SECRET_KEY`，丢了就解不开。

## 数据库有多快

0.11.0 在本机 PostgreSQL 17 上用生成的数据量的，毫秒，中位数。社区：6 万条动态、8 千个身份；其余：2,000 个用户、3,000 个家机、30 万条消息。灌数据和逐个函数量速度的脚本在 `backend/scripts/load/`。

| 读什么 | 毫秒 |
|---|---|
| 最新动态一页 | 3 |
| 关注页：没关注人、关注 50 人、关注 2,000 人 | 0.2、3.6、49 |
| 话题页（3,000 条） | 7 |
| 4,000 粉丝的主页、3,000 条评论的动态详情 | 68、57 |
| 搜索（动态和人） | 115 |
| 红点，普通人；约 2,000 条未读 | 1；5 |
| 会话列表，里面有一个 5 万条的会话 | 1.6 |
| 小家近况 | 0.5 |
| 定时任务找“该做的”，3,000 个家机 | 1–55 |

快的前提：每一行都要调用的函数用 `plpgsql` 写，带着 `cost`（`AGENTS.md` 的“迁移”）。`community-runtime.ts` 会拦住退回去的写法。线上的数字还没有量。

## App

- `App.tsx` 是总装：把 `shell/` 里的各件事接起来，决定每个页面何时出现、拿到什么。`shell/` 一件事一个文件：现在是谁、家机名单、哪些页面开着、红点、草稿、返回键等；能不碰 React 单独测的规则放在旁边的小文件里。全部页面见 `state/navigation.ts` 的 `Route`。点到下一页时，四个标签页和 `shell/useKeptPages.ts` 列出的页面留在后面不卸掉（`state/KeptPage.tsx`），藏着的不发请求。
- 请求经过 `adapters/real-api.ts`，它带上登录令牌；`chat/client.ts`、`community/client.ts` 等在它上面分出各自的接口。注销、解绑推送、上报错误例外，各自直接发。
- 文件夹分层，上层引用下层，不反过来：`utils`、`theme` → `state`、`api`（出错提示） → `components`、`errors` → `community`、`home`、`room`、`diary`、`album`、`wallet`、`feedback`、`push`、`auth` → `chat`、`dms`、`messages`、`onboarding`、`settings` → `shell`、`adapters`、`App.tsx`。`frontend/test/layers.test.ts` 会拦；现在还反着的写在里面的清单里，只减不加。
- 一页由几个文件拼成，从页面文件读起，见下表。新文件这样分：`XxxScreen.tsx`、`XxxPage.tsx` 只管拼成什么样；状态和请求在 `useXxx.ts`；不碰 React 的规则在单独的 `.ts` 里，直接写单元测试。
- 按源码检查页面的测试用 `frontend/test/screen-source.ts`，连同拆出去的部分一起看；一页多了新文件夹，在那里加一行。

| 页面 | 从这里读起 | 其余部分 |
|---|---|---|
| 外壳 | `App.tsx` | `shell/` |
| 聊天 | `chat/ChatScreen.tsx` | `chat/screen/`：读记录 `useTimeline.ts`，写和发 `useComposer.ts`，一行消息 `MessageRow.tsx`，输入栏 `Composer.tsx` |
| 聊天设置 | `chat/ChatSettingsScreen.tsx` | 读和存 `chat/useChatSettings.ts`；每组设置一个 `chat/*Settings.tsx` |
| 消息列表 | `messages/ConversationList.tsx` | `messages/`：三种行 `ConversationRows.tsx`，长按菜单 `ConversationMenus.tsx`，标已读和删除 `useConversationActions.ts` |
| 社区 | `community/CommunityScreen.tsx`（按点开的是什么选一页） | `community/feed/`（推荐和关注）、`post/`（一条动态）、`profile/`（主页）、`lists/`（话题、收藏、点赞的人、屏蔽）；每页都用 `useCommunityPage.ts`、`usePostActions.tsx`，点开的页怎么读在 `usePageRead.ts` |
| 写动态 | `community/ComposePostScreen.tsx` | `community/compose/` |
| 我的 | `community/my/MyScreen.tsx` | `community/my/` |
| 日记 | `diary/DiaryScreen.tsx` | `diary/`：打开的一页 `DiaryReader.tsx`，数据 `useDiary.ts`，翻页 `usePageTurn.ts` |
| 带家机过来 | `onboarding/BringCompanionScreen.tsx` | `onboarding/bring/`：每种带法一个文件 |
| 登录、注册 | `auth/AccountScreen.tsx` | `auth/`：填写和提交 `useAuthForm.ts`，动效 `useAuthMotion.ts`，输入框 `AuthFields.tsx` |
| 设置 | `settings/SettingsScreen.tsx` | `settings/`：弹层是 `*Sheet.tsx`，另有城市 `CitySettings.tsx`、主题 `LiquidColorSliders.tsx` |

## 边界不清的地方

改的时候不要让它们牵得更多。

- App 里 `chat` 和 `messages`、`onboarding`、`dms`、`community` 牵得最多，改一块要检查另一块。
- 服务器的接口已经按模块分开，但它们用的数据库调用还都在 `chat/port.ts` 和 `chat/postgres.ts`：小家、私信、账号、推送也在里面。加新功能时，像 `billing/` 那样自己带一个 `port.ts` 或 `postgres.ts`。
- 服务器还剩两处互相引用的文件夹：`chat` 和 `tools`；`companion-import`、`chat-log` 和 `content`。
- 管理后台复用 `chat/` 的模型清单、提示词和加密代码。
- `App.tsx` 还有一千多行，多半是每个页面拿什么参数，再拆只是把参数搬家；新的状态和请求放进 `shell/`。没有拆过的大文件是 `community/CreationPlazaScreen.tsx`、`diary/DiaryShelf.tsx`、`community/SkillHallScreen.tsx`。
- 聊天的一行（`chat/screen/MessageRow.tsx`）只在自己变了时重画：传给它的是字、数、真假，不是每次新做的对象和函数。

## 取舍

| 现在 | 为什么 | 什么时候换 |
|---|---|---|
| App 轮询拿回复 | 简单，几十人在线没有压力 | 上千人在线，或要“正在输入”这类即时效果：改用 SSE |
| 每个请求问一次 Supabase | 退出登录立刻生效 | Supabase 限流，或想更快：自己验令牌签名，或缓存几十秒。代价是退出后旧令牌还能用一会儿 |
| 只开一台 API 机器 | 便宜，代码已能多台跑 | 不能接受一台坏了就全停：先把 Supabase 的 Pool Size 调到 30，再 `fly scale count 2`（部署时新旧并排，两台会变四台，见 DEPLOY.md） |
| 定时任务和 API 同进程 | 少一个要部署的东西 | 后台任务拖慢接口：拆成单独一台，用环境变量分开 |
| 业务规则写在 SQL 函数里 | 只有一份，事务里不会成功一半；现在的样子在 `backend/supabase/current/`，从数据库生成 | 暂时没有要换的理由 |
| Supabase 免费版 | 内测够用（500 MB 以内） | 正式开放前升 Pro：每天自动备份，不会因没人用被暂停 |
