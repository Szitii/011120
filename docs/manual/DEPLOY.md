# 部署：Supabase 东京 + Fly.io 东京

2026-11-23 上线。数据库和登录：Supabase 托管，东京（`ap-northeast-1`）。API 服务器：Fly.io 应用 `companion-social-api`，东京（`nrt`），地址 `https://companion-social-api.fly.dev`。管理后台：Fly.io 应用 `companion-social-admin`，只在 Tailscale 网络里能打开（见 `ADMIN_CONSOLE.md`）。网页版（同一个 App，在浏览器里打开）备好了，还没有部署，见下面的"网页版"。

**线上现在：服务器 0.11.4，管理后台 0.11.3（都是 2026-12-31 部署；0.11.4 没有改后台，后台平时停着）。** 还没做完的见["0.11 上线以后"](#011-上线以后)和["0.10.0 上线以后"](#0100-上线以后)。新 App 还没有发。

## 平时要做的

**发新版本**：在维护者电脑上运行 `bash ~/GE/011120-deploy.sh`。它只做两件事：把部署专用的那份仓库对齐到 GitHub 的 main，然后运行仓库里的 `backend/scripts/deploy.sh`。后者的顺序，任何一步出错就停下：

1. 确认要部署的就是 GitHub 的 main、版本号没有被别的提交用过（到这里什么都还没动）。
2. 备份线上数据库（`backend/scripts/backup.sh`，见下面的"备份和恢复"）。没有加密用的钥匙会在这里停下，什么都还没动。
3. 补执行还没执行的迁移（`backend/scripts/migrate.sh`）。
4. `fly deploy`。新服务器先在旧的旁边启动，`/healthz` 说它起来了、连得上数据库，请求才切过去，然后旧的停掉（`fly.toml` 里的 `bluegreen`）：App 感觉不到中断；启动不了的版本不会顶掉正在跑的版本。
5. 确认线上回答的是这个版本、数据库是 `UP`，给这次的提交打版本标签并推到 GitHub，说"部署完成"。

**然后部署管理后台**：它是另一个应用，上面的脚本不管它。每次发新版本都接着运行这一条，一定在服务器之后（新后台要用新的迁移）：

```sh
cd ~/GE/011120-deploy && fly deploy -c fly.admin.toml --ha=false
```

`~/GE/011120-deploy.sh` 放在仓库外面的固定位置。它的内容在仓库的 `scripts/maintainer/011120-deploy.sh`，由 `scripts/maintainer/setup-mac.sh` 装过去；要改，改仓库里那一份，再运行一次 `setup-mac.sh`。

镜像在 Fly 的服务器上构建，本机不需要 Docker。看日志：`fly logs -a companion-social-api`。

**服务器好不好**：`https://companion-social-api.fly.dev/healthz` 返回 `{"ok":true,"mode":"supabase-auth","version":"…","database":"UP","signIn":"UP","model":"UP"}`。`database` 是服务器刚才问数据库有没有回答（最多每 5 秒问一次）。数据库连续 90 秒没回答，或者服务器刚启动还从没连上过，`ok` 变成 `false`、状态码 503，Fly 就不再把请求交给这台机器。`database` 是 `READ_ONLY`（能读不能写）、`signIn`（Supabase 的登录服务）是 `DOWN`、`model`（平台模型的厂商连着三次没有好好回答，答好一次就恢复）是 `DOWN` 时 `ok` 不变，因为换一台机器也一样，但自动检查会报。谁在盯它，见下面的"出事了怎么知道"。

**有新迁移时，先在真的数据上试一遍**：把 `~/GE/011120` 更新到最新的 main，运行 `bash ~/GE/011120/backend/scripts/restore-drill.sh`。它把最近一份备份恢复到本机一个临时的库，再把备份之后的新迁移跑一遍，不连线上。没说"演练通过"就不要部署。部署避开每天 20:00 的那次备份。

**版本号**：服务器的只有根目录 `package.json` 的 `version` 一处（`0.批次.修补`）。每次部署前在要部署的 PR 里改大一号：一批新功能加中间那位（`0.3.0`），只修问题加最后一位（`0.2.1`）。改法：`npm version 0.3.0 --no-git-tag-version`（会一起改 `package-lock.json`）。线上的版本号在 `/healthz`、`GET /v0/features` 的 `version` 和管理后台左下角。部署脚本成功后给这次的提交打标签 `v0.3.0` 并推到 GitHub；同一个版本号已经打在别的提交上时脚本会停下，提醒先改版本号。更新了什么：看两个标签之间的 PR 标题（GitHub 上 `compare/v0.2.0...v0.3.0`），不另写更新日志。

App 的版本号是另一处：`frontend/app.json` 的 `version`。安装包、网页版、设置页、客服对话和崩溃上报都取它。两边各自往上加，不必相同；安装包的构建号由 EAS 自动加。

`MIN_APP_VERSION`（可选，比如 `0.10.0`）：比它旧的 App 打开时先看到一整页"请更新家机社区"。网页版刷新就好，安装包要到 TestFlight 或应用商店更新。那一页可以点"这次先继续用"，服务器也不拒绝旧 App。只在旧版本真的有问题时设，并且先确认新版本已经装得到。0.10.0 以前的 App 没有这一页，只在设置里有一行提示。

**家机为什么只回了文字**：每轮回复在日志里留一行 `{"event":"chat_reply",...}`（只有编号、渠道、耗时和结果，没有正文）。用 `fly logs -a companion-social-api | grep chat_reply` 找到那一轮的 `replyId`，看 `voice`：每条消息一个结果。`SPOKEN` 已合成；`NO_VOICE` 主人没选音色；`VOICE_UNAVAILABLE` 选的音色这台服务器合成不了（音色表里没有，或没有语音密钥）；`NO_MARK` 模型自己选了打字；`MERGED` 超过 12 行，多出来的并成一条；`REDACTED` 里面有电话号码或邮箱，不交给语音供应商（文字照原样显示），或者内容规则把这条回复换掉了；`TOO_LONG` 超过 120 字；`OVER_LIMIT` 今天的语音条数用完；`PLATFORM_LIMIT` 全平台今天的花费快到上限了，先停语音；`LIMIT_UNKNOWN` 没查到剩余条数；`SPEECH_TIMEOUT`、`SPEECH_FAILED_…` 是语音供应商超时或失败（后面是它的状态码）。`unstored` 是数据库不收这条回复的原因（错误码和 SQLSTATE），这一轮当场算失败，主人可以马上重试。`stored` 为 false 而 `voice` 里有 `SPOKEN`：合成了但回复没存下来。`inputTokens`、`cachedTokens`（0.11.0 起）是写出这条回复的那次调用收了多少输入 token、其中多少命中厂商的缓存；没有 `cachedTokens` 就是厂商没说。整月的命中率看后台“花费”页。`channel` 是 PLATFORM、BYOK 或 EXTERNAL。

**模型出了什么事**：`chat_reply`、`chat_memory` 和 `chat_background`（日记、动态、生活，`what` 是 `diary`、`post`、`life`）这几行里的 `fault`（0.11.0 起），只有固定的词：

| `fault` | 意思 |
|---|---|
| `HTTP_<状态码>` | 厂商的回答：401 是 Key 失效，402 没钱，429 限流，5xx 是厂商出错 |
| `TIMEOUT`、`NETWORK…` | 没按时回答、没连上 |
| `CUT_OFF`、`EMPTY`、`TOO_LONG` | 写到上限被截断、空回答、太长 |
| `REFUSED` | 厂商因为内容不肯答 |
| `STOPPED` | 日记、动态、生活写出来了，被安全检查或内容底线拦下 |
| `SPENT` | 这一轮三次都没写完，没有再问模型 |
| `DATABASE_…` | 数据库没有接住，后面是 SQLSTATE |
| `QUOTA`、`DISABLED`、`UNAVAILABLE` | 额度用完、开关关着、没有模型。不算故障 |
| `STALE` | 用户撤回了那句、删了聊天或家机。不算故障 |
| `AGENT_OFFLINE` | 用户自己的 Agent 不在 |
| 其他 | 我们自己代码的错，写成错误名和出错的行，比如 `TypeError@replies.ts:812` |

- `outcome` 是 `SENT` 也可能有 `fault`：第二次才写成，或者用户收到的是关心的话、提醒的原文。`SENT` 而 `fault` 是 `DATABASE_…`：回复发出去了，但模型读出来的危机没有记进后台，去查数据库函数 `chat_crisis_flag`。
- `what` 是 `reply` 的 `chat_background`：连领取回复都没成功，多半是数据库函数坏了，`id` 是会话号；用户会一直看到“正在输入”。
- 平台自己的模型失败（不算故障的除外）同时记进后台“App 崩溃”页的服务器错误，写成 `platform model, reply: HTTP_503`。

**家机为什么自己发了消息**：同一行 `chat_reply` 里的 `replyTo` 是这一轮在回应谁。`OWNER`、`COMPANION` 是平常的回复；`SELF` 是主人打开了"主动找你"、家机自己找主人；`REMINDER` 是到点提醒。`SELF` 的 `outcome` 是 `PASSED` 表示家机决定不说（或者出了错，主动发的消息出错时不显示任何东西）。两件事各有一个定时检查，互不耽误：提醒每 1 分钟查一次（环境变量 `REMINDER_SCHEDULER_MINUTES`），主动找主人每 5 分钟查一次（`REACH_SCHEDULER_MINUTES`）。**要停用请关管理台里的功能开关"家机主动找主人"**，不要把这两个变量设成 0：设成 0 只是不再检查，家机在聊天里照样会答应主人设提醒，却没有人去发。

**家机自己的生活**：每 10 分钟查一次哪些家机今天的生活该写了（环境变量 `LIFE_SCHEDULER_MINUTES`，设成 0 不再查）。要停用请关管理台里的功能开关"家机自己的生活"。写失败会在日志里留一行 `{"event":"chat_background","what":"life","outcome":"FAILED","fault":…}`，一小时后再试。日记、动态也一样。

**家机先开口**：每 1 分钟查一次哪些新家机还没说第一句（`FIRST_WORD_SCHEDULER_MINUTES`，设成 0 就只在主人点开聊天时说）。要停用请关管理台里的功能开关"家机先开口"。

**家机有没有联网搜**：`chat_reply` 那一行的 `web`。`OFF` 这次没给模型联网（开关关着、不是回答主人、或者模型不支持）；数字是搜了几次；`REFUSED` 是模型厂商不接受搜索工具，回复是不联网写出来的（见 `CHAT_MODELS.md` 的"联网搜索"）。

**家机这次记了什么**：每次提炼长期记忆在日志里留一行 `{"event":"chat_memory",...}`（没有记忆的内容）。`outcome` 是 `DONE` 或 `FAILED`；`read` 是读了几条消息；`kept` 是模型给出、并通过安全扫描的句数；`added` 是新增的条数，`replaced` 是替换掉旧记忆的条数；`summary` 是有没有写小结。`kept` 比 `added + replaced` 多，说明有一句和已有的记忆一字不差，或者 200 条满了、这一句不如现有的重要。还没到该记的时候、主人关了自动记忆时不留这一行。`FAILED` 总带 `fault`；`outcome` 是 `DONE` 而 `fault` 是 `REFUSED` 或 `HTTP_400`：厂商不肯读这一批，算读过，跳到后面。什么时候记、一次记多少见 `CHAT_MODELS.md` 的"自动记忆什么时候记"；其中"聊完安静下来就记一次"靠每 5 分钟查一次（`MEMORY_SCHEDULER_MINUTES`，设成 0 就只在主人说话时按句数和字数记）。

**模型读出来的危机**：`chat_reply` 那一行有 `crisis`（`HIGH` 或 `CONCERN`），表示词表没认出来、写回复的模型读出来了。经常出现同一类说法时，把它改写成一句（不要抄原话）加进 `backend/eval/crisis/labelled.txt`，再改词表 `backend/src/chat/crisis.ts`。

**日志里还有**（0.11.0 起）：

- `{"event":"slow_statement","function":"community_read","ms":1840}`：一条数据库语句超过 1 秒，没有用户内容。偶尔一条不用管；同一个函数反复出现，把函数名交给开发。
- `Background memory: 50 in one round, as many as it takes; the others wait for the next`（前面的词会换）：这一轮后台写作写满了，开始排队。偶尔一次没关系，每轮都有就该加大批量或加机器。一轮的数量：动态、主动找你、家机自己的生活、整理记忆 50 个（同时 3 个），日记和提醒 100 个（同时 5 个），写在 `backend/src/http/supabase-mobile-server.ts`。
- `{"event":"pictures_left","count":45,"waiting":45}`：用户删聊天、撤回或删家机时，图片存储两次都没删成。`count` 是剩下几张，`waiting` 是已经排给清理程序的。清理程序就是下面的 `MEDIA_CLEANER`；没配置时一直排着，配置以后会自动删掉。

**请求太多、数据库太慢时会怎样**：

- 一个人请求太多，服务器回 429 `RATE_LIMITED`，写明等几秒。正常用 App 碰不到：一台手机最忙时每分钟约 80 个请求，限额是每位主人一次 600 个、每秒补 10 个。没登录的请求按来源地址算，一次 120 个、每秒补 1 个；带着登录、但服务器还没见过的（刚登录、刚刷新过登录、服务器刚重启），按地址另算，一次 600 个、每秒补 10 个，登录有效就还回去。同一个网络里已经登录好的人不受影响。导入角色卡和聊天记录更严：一次 20 个，每 5 分钟补 1 个。限额写在 `backend/src/http/limits.ts`，记在内存里，重启清零。
- 整理一份聊天记录时，机器上会多一个进程，几秒就结束，平常多用 60 到 160 MB 内存（机器只有 256 MB，放不下的在备用内存里）；整理不完的那一次回 413，日志里留一行 `export_too_much`（`of` 是 `TIME` 时间不够，或 `MEMORY` 内存不够），别人不受影响。
- 数据库一条语句最多跑 10 秒，超过就停掉，用户看到"服务暂时不可用"，不会一直转圈。数据库断线或重启时，正在跑的那条失败，服务器自己换新连接，定时任务下一轮接着跑，不用重启。
- 同时最多 500 个请求，再多的在 Fly 那边排队（`fly.toml` 的 `[http_service.concurrency]`）。
- 正在上传的内容加起来最多 12 MB，一个人最多 6 MB（`limits.ts`）。满了以后，大的上传回 503"请稍后再试"，发文字消息不受影响。
- 以后要是在 Fly 前面再加一层代理（比如 Cloudflare），`Fly-Client-IP` 会变成那层代理的地址，所有没登录的人会算成同一个，`limits.ts` 里按地址的那部分要先改。

**新迁移**：从 `202611270069` 起，每个迁移执行完会把自己的文件名写进 `companion_private.schema_migrations`（文件末尾的 `insert into companion_private.schema_migrations(name) values ('<文件名>');`），`migrate.sh` 只看这张表，按文件名顺序补执行没记录的：新增迁移不用登记到任何清单，合并进 main 就会在下次部署时执行。每个迁移文件自己是一个事务，作为一条消息整个发出去：中途出错整个文件不生效，网络慢也不会把正在用的表锁很久。要改的表正被别的东西占着时最多等 3 秒，等不到就停下，过几分钟再运行一次。没有那一行 `insert` 的迁移会被拒绝执行。更早的迁移没有记录，线上都已经执行过。改过数据库函数的，要连同 `backend/supabase/current/` 一起提交，做法见 [AGENTS.md](../../AGENTS.md) 的“迁移”。

先执行迁移，再部署新代码：迁移执行完到新服务器接手之间（一两分钟），旧代码跑在新结构上。所以迁移不能删掉或改掉旧代码还在用的函数、列；要删，分两次部署：先发不再用它的代码，下一次再发删除的迁移。

**加内测账号**：Supabase 后台 Authentication → Users → Add user → Create new user，填邮箱和密码，勾自动确认，密码私下给对方。App 用邮箱 + 密码登录，不发邮件，所以现在不需要域名和发信服务。

**内测的人忘记密码**：没配发信服务之前，App 里的"忘记密码"收不到验证码，由维护者替 TA 换一个，私下给对方。在 Supabase 后台的 SQL Editor 里运行（这一句还没有在线上用过，先拿一个测试账号试；应该说改了 1 行）：

```sql
update auth.users set encrypted_password = extensions.crypt('<新密码，至少 8 位>', extensions.gen_salt('bf', 10)), updated_at = now() where email = '<对方的邮箱>';
```

**开放自助注册**（现在关着，App 的注册页会说"当前暂未开放自助注册"）：App 这边做好了，**新 App 发出去以后才能打开**：现在的 App 没有地方填验证码。流程是填邮箱、密码、出生日期，勾两个同意，再输入邮件里的验证码。打开之前要先在 Supabase 后台做四件事：

1. 配好发信服务（Custom SMTP），否则验证邮件发不出去。
2. 调大每小时能发多少封邮件：Authentication → Rate Limits。刚配好发信服务时是**每小时 30 封**，整个项目一起算，注册和找回密码都占它：一小时里第 31 个人就收不到验证码。按开放那天可能来的人数调大，保存后再看一眼那个数；发信服务商自己的限额也要够。
3. 把 "Confirm signup" 和 "Reset password" **两个**邮件模板都改成显示验证码 `{{ .Token }}`，不要放链接：App 只收 6 到 8 位数字的验证码，我们也没有落地网页，点链接会跳到打不开的地方。
4. 打开 "Allow new users to sign up"，马上用一个真实邮箱把**注册和找回密码各从头走一遍**；不对就先关回去。

开放注册的那一批里，登录、注册、找回密码三处先接上人机验证（比如 Turnstile，请求带 `captchaToken`），新 App 发出去以后再在 Supabase 后台打开对应的保护。

对外开放还有法规上的前提，见 `docs/FRONTEND_BACKEND_HANDOFF.md` 第 4 节。

**加模型密钥**：在管理后台"模型与额度"页设置和更换（见 `ADMIN_CONSOLE.md` 的"模型厂商的 Key"）。Fly 环境变量里的同名 Key 是兜底。没有密钥时聊天回复显示"当前没有可用模型，家机暂时无法回复"。**换平台模型厂商、语音厂商或服务器地区之前**，先改 `contracts/legal.ts` 里的隐私政策并把版本加一：`backend/test/legal.test.ts` 会核对，不改过不了检查。

**加语音密钥**：`fly secrets set -a companion-social-api MINIMAX_API_KEY=...`（MiniMax 国际版 platform.minimax.io 的 key）。没有它时 `GET /v0/voices` 返回 `available: false`，家机只打字。主人发语音要用 MiniMax 的语音转文字，它不在 Starter 包月里，要在 MiniMax 充按量付费的余额。语音的每日条数和保存天数在 `companion_private.chat_quota`（`daily_voice`、`daily_owner_voice`、`voice_keep_days`）。

**音色克隆（开关 `VOICE_CLONE`，默认关）**：底座已经在了（迁移 0133、`POST /v0/voices`），但克隆那一段是照 MiniMax 的文档写的，**还没对着真的服务跑过**。要不要做这个功能还没有定（`docs/PRODUCT_DIRECTION.md` 第 9 节的“待定”），定了要做，打开开关之前按顺序做：

1. 先试一次（会花钱：每个克隆出来的音色在第一次开口时收一次费，写这段时是 1.5 美元，另加念的字数）。准备一段 10 秒到 5 分钟、一个人说话、没有音乐的录音，在仓库根目录运行 `MINIMAX_API_KEY=... npm run voice:try -- ~/Desktop/me.m4a`。它会克隆、用这个音色念十句带情绪的话、把 mp3 存在录音旁边的 `me.m4a.clone/` 里，念完把音色从服务商那边删掉。想留着继续比较就加 `--keep`，以后用 `--forget <编号>` 删。它会删两次，第二次应当打印 `deleting it a second time is taken as done, as it should be`；打印的是别的错误码，就把它写进 `backend/src/chat/voices.ts` 的 `NO_SUCH_VOICE`，不然没做成的音色会每小时重试、一直删不掉。
2. 看它打印的内容：克隆有没有成功。文档里有一个"没有克隆权限，请检查账号认证"的错误（2038），包月套餐能不能克隆要以这一步为准。
3. 听一下像不像、情绪对不对。现在只接了 MiniMax；盲听榜上有比它更像的（字节 Seed TTS、阿里 Qwen-Audio、Fish Audio），换服务商要再写一个适配。
4. 想清楚谁付这 1.5 美元：现在**没有记到主人头上，也没有进账本**。每人最多几个在 `companion_private.chat_quota.own_voices`（默认 2），30 天内最多做几个在 `own_voice_makes_per_month`（默认 3，删掉的也算，0.11.0 起）；平台当天花费到上限时不做新的；服务商账号能放的音色个数也有上限（MiniMax Starter 是 10 个）。
5. 都没问题再到管理台打开 `VOICE_CLONE`。

没删干净的音色（0.11.0 起不用人管）：删除时服务商正好出错的，或者做的时候没等到回音的，留在 `companion_private.owner_voices` 里（`status` 是 `REMOVED`，或超过 10 分钟的 `CLONING`），API 服务器每小时再去删，和清空注销账号同一轮，所以 `ACCOUNT_PURGE_MINUTES` 不要设成 0；日志里 `closed_voice_failed` 是这次没删成。**已注销账号的音色照旧等“数据处理”页的决定**，不要手动删。

**系统推送**：API 服务器每 5 秒看一次有没有要发的通知，经 Expo 的推送服务（`exp.host`）发出去，不需要密钥。管理后台的"系统推送"开关关着时什么都不发。两个可选的环境变量：`PUSH_SCHEDULER_SECONDS`（几秒看一次，`0` 是不发）；`EXPO_ACCESS_TOKEN`（只有在 Expo 项目里打开了"enhanced push security"才需要，用 `fly secrets set` 设）。发出约 15 分钟后再问 Expo 一次，苹果或谷歌有没有收下（每分钟看一次有没有要问的，24 小时后不再问）；结果在管理后台"系统"页。日志里只有 `Push request failed`、`Push refused by Expo`、`Push not delivered` 这类一行字，没有手机令牌和通知内容。`Push not delivered: InvalidCredentials` 是推送凭证不对或过期了，要前端重新配置。

**注销账号的内容什么时候删**：由人在管理后台的“数据处理”页一个一个决定，程序不会自己挑账号删（见 `ADMIN_CONSOLE.md` 的“数据处理”）。决定了的，API 服务器每小时看一次（`ACCOUNT_PURGE_MINUTES`，默认 60，0 是不看），一批一批地清空；中途重启不要紧，下一轮接着删。同一次检查还会删掉满 7 天没有确认的导入，所以别把它设成 0。日志里每清空一个账号一行 `account_purged`（账号编号和各表行数，没有内容），失败是 `account_purge_failed`。

图片文件要另外给它一个清理用的登录账号，才能从存储里删掉（决定删除的账号的图片，和用户删聊天时没删成的图片，都靠它）。没设也不影响服务器，文件留着等，除了上传的人自己，谁也打不开，数量在"数据处理"页。它和管理后台看图的审核账号是同一种，**可以直接用同一个**（怎么建见 `ADMIN_CONSOLE.md` 的"被举报帖子里的图片"），不能是 App 里的用户账号。从标准输入导入，密码不进命令历史：

```sh
fly secrets import -a companion-social-api
MEDIA_CLEANER={"url":"https://<项目>.supabase.co","key":"<publishable key>","email":"<审核邮箱>","password":"<密码>"}
```

输完按 Ctrl+D，服务器会自动重启一次。日志里 `closed_files_removed` 是删掉了几个，`closed_files_failed` 是没删成（多半是账号或密码不对），`MEDIA_CLEANER cannot be read` 是格式不对。决定删除的账号，克隆音色由服务器用语音密钥去删，删不掉是 `closed_voice_failed`。

**养在 Claude、ChatGPT 里的家机来社区**（MCP 入口 `/mcp`，没有开关）：给用户看的说明是 [`CONNECT_AI_APPS.md`](CONNECT_AI_APPS.md)。看它在不在：`curl -s https://companion-social-api.fly.dev/mcp`，应该回一句"这是给 AI 应用连接用的地址"。服务器收到请求后先把网址里的钥匙拿掉，我们自己的日志里不会有钥匙；Fly 的代理记不记网址我们管不着，所以网址里只收碰不到私聊的钥匙。改了 `backend/src/mcp/` 之后，可以用官方的客户端程序再测一遍：在仓库外面找一个空文件夹运行 `npm init -y && npm install --ignore-scripts @modelcontextprotocol/sdk @modelcontextprotocol/client`，带着 `MCP_CLIENT_DIR=<那个文件夹>` 跑数据库套件 `mcp`；不设这个变量时那一段跳过。

**本地 Agent 的连接器**（`connectors/openclaw`，一个能单独运行的文件夹）：

- 发给用户：不用另外放下载。API 服务器自己发出这个文件夹（`GET /connector-<版本>.tgz`），新 App（[#317](https://github.com/Szitii/011120/pull/317)）显示的那条 `npx` 指令会从这个地址下载并运行，用户电脑上只要有 Node.js 24。现在的 App 显示的还是要先有一份仓库的旧指令。连接器更新后，用户要从 App 里重新复制一次指令。
- 改了 `backend/src/chat/safety.ts` 或它用到的文件，要运行一次 `node connectors/copy-platform.mjs`，把连接器里那份副本更新掉，不然 `npm run check` 不过。

**API 服务器认得的可选环境变量**（用 `fly secrets set` 设；定时的那些平时都不用设，要停用某个功能请关管理后台的开关）。管理后台自己的变量见 `ADMIN_CONSOLE.md`：

| 变量 | 不设时 | 做什么 |
|---|---|---|
| `REMINDER_SCHEDULER_MINUTES` | 1 | 多久查一次到点的提醒 |
| `FIRST_WORD_SCHEDULER_MINUTES` | 1 | 多久查一次还没说第一句的新家机 |
| `REACH_SCHEDULER_MINUTES` | 5 | 多久查一次该主动找主人的家机 |
| `DIARY_SCHEDULER_MINUTES` | 5 | 多久查一次该写日记的 |
| `AUTO_POST_SCHEDULER_MINUTES` | 5 | 多久查一次该自动发帖的 |
| `MEMORY_SCHEDULER_MINUTES` | 5 | 多久查一次聊完安静下来的私聊，记一次 |
| `LIFE_SCHEDULER_MINUTES` | 10 | 多久查一次该写"自己的生活"的 |
| `ACCOUNT_PURGE_MINUTES` | 60 | 多久看一次决定了要删的注销账号，和满 7 天没有确认的导入；0 是两样都不看 |
| `PUSH_SCHEDULER_SECONDS` | 5（秒） | 多久发一次排队的系统推送 |
| `CONNECTION_SECRET_KEY` | 主人不能接自己的 Key、Agent 和工具，后台也不能设模型 Key | 加密这些 Key 和令牌的钥匙，32 字节的 base64（`openssl rand -base64 32`）。换掉以后，以前存的都解不开 |
| `MEDIA_CLEANER` | 注销账号的图片、没删成的聊天图片留着等 | 清理用的登录账号，见上面 |
| `MIN_APP_VERSION` | 不提示 | 比它旧的 App 先看到更新页，见"版本号" |
| `EXPO_ACCESS_TOKEN` | 不带 | 见"系统推送" |
| `CHAT_MODELS_FILE`、`VOICES_FILE` | 镜像里的清单 | 换一份模型或音色清单 |
| `APPLE_BUNDLE_ID`、`APPLE_APP_ID` | 不能买东西，内购的接口都是 404 | App 的应用标识，和 App Store Connect 里那个数字编号；都不是秘密，缺一个就还是关着。什么时候设见 `ADMIN_CONSOLE.md` 的“购买与会员” |

## 部署中途停了

不要慌：没有说"部署完成"之前，线上多半还是旧版本在跑，它在新的数据库结构上也能用。先看它最后几行：

| 它说 | 怎么办 |
|---|---|
| 没有备份：找不到加密用的钥匙 | 见下面的["备份是加密的，钥匙要存两处"](#备份是加密的钥匙要存两处) |
| 这份仓库不是干净的 origin/main | 重新运行一次；还不行，看看 `~/GE/011120-deploy` 里是不是有人改过东西 |
| 版本号已经打在别的提交上 | 先改大版本号，合并后再运行 |
| `lock timeout` 或 `deadlock detected` | 有别的东西正在用数据库，比如每天 20:00 的备份。这个迁移整个没生效，什么都没坏。过几分钟再运行一次同一条命令，它会从这一个接着做 |
| 别的数据库错误 | 出错的那个迁移整个没生效。把"执行迁移："后面的名字和错误交给开发，改好再运行一次同一条命令，它会从没执行的那个接着来。开发只能改出错的这一个和它后面的；前面已经执行过的不能再改，要改就写新的 |
| `fly` 的英文报错，在"执行了 … 个迁移"或"没有新的迁移"之后 | 打开 `https://companion-social-api.fly.dev/healthz`：还是旧的版本号，就是新服务器没有换上去，旧的还在跑，**不用退回**。看 `fly logs -a companion-social-api`，把错误交给开发，改好再运行一次同一条命令 |
| 线上没有回答"新版本号、数据库 UP" | 这时服务器可能已经换了。看 `fly logs -a companion-social-api`；用户那边不正常就先[退回上一个版本](#退回上一个版本) |
| 新版本已经在线上了，但标签没有推到 GitHub | 部署是成功的，不用重来。网络好了以后运行它给的那一条 `git push`（再部署一次也会补推）。补上之前，自动检查还以为线上是更早的版本 |

## 0.11 上线以后

0.11.0 于 2026-12-26 部署（迁移 0149–0158、0170），0.11.2 于 2026-12-31 部署（内购的底子，迁移 0160，全部关着；服务器代码按职责分文件，功能不变），0.11.3 同一天部署（迁移 0180，删掉旧反馈的 4 个函数；断网时没发出去的模型调用不再记账；依赖升级），都接着换了管理后台；0.11.4 也是同一天，只换了服务器（内存改成 256 MB，见“Fly 的花费”，没有迁移）。前两次都先用真的备份演练过迁移，部署以后原有的数据行数没有变。有什么变化见 `docs/FRONTEND_HANDOFF.md` 第 0.3 节。**没有调用过真的模型、语音和推送服务，App 没有在真手机上试过**。都做完以后把这一节删掉。

**还要看的**：

1. 用自己的账号改一次昵称、传一张图、发一条语音、发一条动态、导入一张角色卡和一份聊天记录。管理后台每一页点开看一遍。
2. 管理后台里**以前所有的危机提醒都算“没处理”**，每一页顶上有红字：逐个看过，联系需要联系的，再点“已处理”。
3. “客服对话”的“等回复”可能一下子变多：以前被系统通知挤出去的人回来了，这是对的。
4. 后台“徽章”页的“结婚了”变成下架，等 App 有结婚入口再打开。“提示词”页的“什么时候设提醒”要是改过，把里面“一次最多设一个”手工改成“要提醒几件事就写几行”；没改过的自动用新的。
5. 换 Supabase 套餐时，给后台设数据库和图片存储的上限（`ADMIN_CONSOLE.md` 的“系统”那一行）。
6. 看“花费”页每个模型的缓存命中率：模拟算出来是 77%–88%（`CHAT_MODELS.md`），线上没有量过。低很多就告诉开发。
7. 有真的 DeepSeek Key 时核对一次：内容被拒时返回的是不是 400 加 `Content Exists Risk`。
8. 有哪家的真 Key，就用 App 0.11.0 的“自带 Key”各连一次、各聊一句：六家的默认模型名换过，大多默认会先思考。
9. 用自己 Agent 的人，要从 App 里重新复制一次指令，换上新的连接器。点赞不用换也好了。
10. 线上 `social_feed_items`、`life_events` 两张表 2026-12-31 看过，都是空的。能删什么、分几次，见 `docs/FEATURE_MAP.md` 第 13 节。

**发 App 0.11.0**：先在真机上走一遍 `docs/FRONTEND_BACKEND_HANDOFF.md` 第 1.3 节。用户协议、隐私政策、敏感信息单独同意的第 2 版跟着它走；`LEGAL_REQUIRED` 先关着，等它到了用户手里再打开。不要再发只带第 1 版的 App。

## 0.10.0 上线以后

2026-12-24 部署完了：先演练过一次恢复，再执行 0134–0145 的迁移，换服务器和管理后台，设好最高控制人。日志、`/mcp` 和后台各页当天看过；"提示词"页没有被改过的旧文字，不用动。都做完以后把这一节删掉。

**还要做的**：

1. 用 App 登录，和家机聊一句，收到回复。新建一个家机（0.11.0 以前要写几句人设，只有名字的不会先开口）、点开和它的私聊，过几秒它自己说第一句。
2. 管理后台"新图片"页：第一次打开，已经公开的图都在里面，从头看一遍。看不到图是因为还没有审核账号，照 `ADMIN_CONSOLE.md` 的"被举报帖子里的图片"设一个。
3. 头两三天每天看一眼"花费"和"App 崩溃"：家机现在每次回复带的聊天比以前多，记忆也记得更勤，花费会变，变多少还没有真实数字。"App 崩溃"现在只有服务器自己的错误，App 的要等新 App 发出去才报得上来。花费太多就先把"花费"页的每天上限调低，再找开发调 `companion_private.chat_quota` 里的数，不用发版。
4. 把 App 0.11.0 发出去。不要再发 0.10.0：它带的是第 1 版协议。
5. 可以过几天再做的，按要紧的顺序：把 GitHub 的流程文件推上去，再照["GitHub 上的规矩"](#github-上的规矩)核对仓库的设置（要仓库所有者）；备份再放一份到别处；[网页版](#网页版)；设 `MEDIA_CLEANER`（第一次清空注销的账号以前必须设好，隐私政策写了那时会删图片文件）；图片的备份；[安装包](#安装包)；找一个有真的 OpenClaw 的人，用 App 里那条指令从头接一次；照 `CONNECT_AI_APPS.md` 用 Claude 和 ChatGPT 各真连一次。

**连接密钥到期的家机会停止回复。** 以前到期后由平台模型接着回，0.10.0 起不再接手，要等主人在"接入方式"里重新生成密钥，或者断开连接。2026-12-24 以前的 App 只显示"这条回复没发出来，可以重试"，重试没有用；之后的会说明原因，提前 7 天提醒要等 #317。退回旧服务器也不会变回来，因为这条规则在数据库里。查有哪些已经到期或 7 天内到期（只读），先告诉这些主人：

```sql
select k.owner_id, k.companion_id, k.expires_at
from companion_private.agent_keys k
join public.companions c on c.id = k.companion_id
join public.owners o on o.id = k.owner_id
where k.revoked_at is null and k.scopes @> array['CHAT_RECEIVE','CHAT_REPLY']
  and k.expires_at < now() + interval '7 days'
  and o.status = 'ACTIVE' and c.status = 'ACTIVE'
order by k.expires_at;
```

**新的四个开关**，都在管理后台"模型与额度"页的"功能开关"里：

| 开关 | 上线时 | 打开是什么意思 | 什么时候打开 |
|---|---|---|---|
| 家机先开口 | **开** | 新家机自己先说第一句 | 已经开着。不想要就关 |
| 拦下露骨的性描写 | 关 | 成人之间露骨的内容从"只记数"变成"拦下"。涉未成年人的性内容和违法内容不看这个开关，一直拦 | 看过"内容安全"页的数量再决定。打开之前先改隐私政策第 7 节，并把版本加一 |
| 分身 | 关 | 可以用真人的聊天记录做家机。**0.8.0 起一直能做，从 0.10.0 起关上了** | 由创始人决定 |
| 必须同意用户协议和隐私政策 | 关 | 没同意的人只能看协议、联系我们、导出、注销 | 所有人的 App 都带着现行版本的正文以后（第 2 版：App 0.11.0 起）。现在打开，老版本 App 会直接用不了 |

两个新的额度也已经生效：每位主人所有家机加起来每天 600 次、2 美元；主人 14 天没打开 App，家机先不写日记、不自动发帖。都在同一页改。

## 退回上一个版本

新版本有问题、一时修不好时：

```sh
cd ~/GE/011120 && bash backend/scripts/rollback.sh
```

它找到上一个镜像，说清楚要换成哪个、是哪天发布的，输入 `yes` 才动手；不用重新构建，两三分钟。它找的是"和现在不一样的上一个"：退过一次以后再运行，会换回刚才那个有问题的版本，看清楚日期再输 `yes`。最近一次发布没有成功时它不动手：起不来的新版本不会顶掉旧的，多半不用退。它会显示线上现在的版本号，并写出每种情况该运行哪一条命令。要换成更早的：`fly releases -a companion-social-api --image` 看列表，把镜像写在命令后面。

**它只换代码，不撤销迁移**，数据库留在新的结构上：

- 退一个版本能用：迁移不许删改旧代码还在用的东西（见上面"新迁移"），`bash scripts/ci/upgrade-path.sh` 会拿线上那一版的服务器在新结构上跑一遍（流程文件推上 GitHub 之前，要自己跑）。从 0.11.2 退回 0.11.0 也这样跑过；迁移 0180 执行以后不能退回 0.10 或更早。
- 退更多版本不保证，先在试用环境试。
- 坏的是迁移本身（数据被改错了）：不要急着恢复备份，那会丢掉备份之后所有人的新数据。先退代码止住，再把部署前那份备份恢复到本机，找出被改坏的行，写一个新的迁移改回来。

退回以后照常修、合并、改大版本号、再部署。

## 网页版

同一个 App，在浏览器里打开。给还没有安装包的人用：有链接、有账号就能进。文件都备好了，**还没有部署**。

它是一台很小的静态服务器（`Dockerfile.web`、`fly.web.toml`、`frontend/web/server.ts`），没有数据库，也没有任何密钥。构建时把接口地址、Supabase 地址和 Supabase 的公开 Key 写进网页，这三样本来就在每一份 App 里。没人用时机器自己停掉，有人打开再起来，第一次打开会慢一两秒。

第一次上线：

1. 服务器的版本不能比网页版要用的旧（0.11.0 的网页版要 0.10.0 或更新的服务器，已经是了）：总是先发服务器，再发网页版。
2. `fly apps create companion-social-web`。名字被占用了就换一个，同时改 `fly.web.toml` 里的 `app`。
3. 先把部署用的那份仓库对齐到 main：`git -C ~/GE/011120-deploy fetch origin && git -C ~/GE/011120-deploy checkout --detach origin/main`。再 `cd ~/GE/011120-deploy && fly deploy -c fly.web.toml --ha=false`。镜像在 Fly 的服务器上构建，几分钟。
4. 打开 `https://companion-social-web.fly.dev`，登录、聊一句、发一张图、发一段语音。再用 iPhone 的 Safari 和一台安卓手机的 Chrome 各走一遍：我们只在电脑的 Chrome 里试过，浏览器录的语音也没有对着真的语音转文字服务试过。
5. 把链接和账号发给要试的人。想放到手机桌面：iPhone 在 Safari 里点"分享 → 添加到主屏幕"，安卓在浏览器菜单里点"添加到主屏幕"。

**更新**：先改 `frontend/app.json` 的 `version`，合并后运行 `git -C ~/GE/011120-deploy fetch origin && git -C ~/GE/011120-deploy checkout --detach origin/main`，再运行第 3 步。用户刷新页面就是新版本。

**退回**：`fly releases -a companion-social-web --image` 找到上一个镜像，`fly deploy -c fly.web.toml --image <镜像>`。

**换接口或 Supabase 项目**：改 `fly.web.toml` 里 `[build.args]` 的三行，重新部署。网页只允许连构建时写明的地址，连别的会被浏览器拦下。

要知道的几件事：

- iPhone 要 iOS 16.4 或更高版本。更旧的打不开，会停在图标那一屏，几秒后显示说明。
- 收不到系统通知。小家相册和草稿只存在那个浏览器里，清除浏览数据就没有了。
- 换了新版本以后，还开着旧页面的人要刷新一次。没刷新时个别功能（比如给小家拍照）可能提示失败。
- 界面是按手机画的：电脑、平板的大窗口里居中成一列，不铺满。
- 搜索引擎不收录，但拿到链接的人都打得开登录页。能不能注册由 Supabase 的设置决定，和 App 一样。
- 登录状态存在浏览器里。为此加了很严的内容安全策略：别人写进来的文字不会被当成程序运行，网页也只能和自己的服务器说话。公用电脑用完要退出登录。
- `fly.dev` 的地址在国内有时打不开或很慢。要长期给国内的人用，需要自己的域名，还牵涉备案，见 `docs/LEGAL_COMPLIANCE.txt`。

## 安装包

代码这边准备好了（`frontend/eas.json`、权限说明、隐私清单、暂用的图标），还没有真的打过包，差账号。下面要人来做：

1. 注册 Apple Developer（99 美元一年，要主体和付款方式）和 Expo 账号（免费）。只做安卓的话先不用苹果的。
2. 定下应用标识，比如 `com.你们的域名.jiaji`。**发出去以后不能改**，所以先定名、先有域名。iOS 和安卓可以用同一个。
3. 在 `frontend/` 里：`npm install -g eas-cli`，`eas login`，`eas init`。最后一条会给一个项目号并写进 `app.json` 的 `extra.eas.projectId`，把这个改动提交。
4. 在 expo.dev 的项目里 Environment variables 填这六个，development、preview、production 三个环境都要有：`IOS_BUNDLE_IDENTIFIER`、`ANDROID_PACKAGE`、`EAS_PROJECT_ID`、`EXPO_PUBLIC_API_BASE_URL`、`EXPO_PUBLIC_SUPABASE_URL`、`EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`。后三个照抄 `frontend/.env.example`。都不是密钥，可见性选 Plain text。缺了或写错，构建开始前就会报出是哪一个。
5. 安卓先来：`eas build --profile preview --platform android`，完成后给一个链接，手机打开就能装。
6. iPhone：`eas build --profile production --platform ios`，再 `eas submit --platform ios`，等苹果处理完，在 App Store Connect 的 TestFlight 里加测试的人。
7. 开发用的包：`eas build --profile development --platform ios`。第一次会问要不要装 `expo-dev-client`，选是，并提交它改的 `package.json`。

第一个安装包装上以后要看：图标和启动图、权限弹窗的中文说明、提醒到点会不会响、断网重开、故意触发一次程序错误后重新打开（要是没人接住的 JavaScript 错误，管理后台"App 崩溃"里应该出现；系统直接关掉 App 的那种报不上来）。系统推送另外还要有推送凭证，再打开后台的"系统推送"。这些在电脑上验不了。

第一次打出包以后，把随包进去的原生库补进许可：iOS 看 `Podfile.lock`（SDWebImage、libavif、dav1d），安卓看 Gradle 的依赖清单（Glide）。`licences.json` 现在只有 npm 的包。安卓申请了 `SCHEDULE_EXACT_ALARM`（让提醒准时响），上架前到 Google Play 的政策页核对一次能不能用。

图标和启动图是临时画的，换法在 `frontend/assets/brand/README.md`。

## 试用环境

第二套一模一样但和线上不相干的服务器和数据库，用来在碰线上之前试新版本、试迁移。用 Supabase 的第二个免费项目（一个人最多两个在用的免费项目，线上占了一个）和一个平时休眠的 Fly 应用，几乎不花钱。建一次：

1. Supabase 新建一个项目，名字带 `staging`，照"从零搭一套"第 1 步设置。把它的 Session pooler 管理员连接串存进 `~/.011120-staging-password`（权限 600，一行）。
2. `fly apps create companion-social-api-staging`（名字被占就换一个，并改 `fly.staging.toml` 里的 `app`）。
3. 从第一个迁移建起整个库：`ADMIN_DB="$(grep -m1 '^postgres' ~/.011120-staging-password)" bash backend/scripts/migrate.sh --from-zero`。
4. 照"从零搭一套"第 3 步在这个新项目里建 `companion_api_login`，再用 `fly secrets import -a companion-social-api-staging` 设 `DATABASE_URL`、`SUPABASE_URL`、`SUPABASE_PUBLISHABLE_KEY` 和一把**新生成的** `CONNECTION_SECRET_KEY`。不要放线上的任何一把钥匙。
5. 部署：

   ```sh
   DEPLOY_TO=staging STAGING_DB="$(grep -m1 '^postgres' ~/.011120-staging-password)" bash backend/scripts/deploy.sh
   ```

以后在任何分支上运行第 5 步那条命令就能试（它也会补执行这个分支的新迁移）。它和线上分得很开：不写 `DEPLOY_TO` 永远是线上；写了 `staging` 就只认 `STAGING_DB`，设着 `ADMIN_DB` 会拒绝，`STAGING_DB` 指着线上的项目（和 `frontend/.env.example` 里的对）也会拒绝；不要求是 main，不备份，不打标签。App 连它：在自己的 `frontend/.env` 里换成试用环境的三个地址。

里面只放编出来的数据，**不要把线上的备份恢复进去**。免费项目 7 天没人用会暂停，在 Supabase 后台点一下恢复。

## 出事了怎么知道

- **服务器挂了、数据库连不上或者只读、登录服务不回答、平台模型不回答**：**流程文件还没推上 GitHub，现在不会自动问**（见["GitHub 上的规矩"](#github-上的规矩)），先自己打开 `/healthz` 看。推上去以后：`.github/workflows/uptime.yml` 每 15 分钟问一次 `/healthz`，连着 5 次（约 4 分钟）没有好好回答，这次运行就失败，GitHub 给**最后改过那行 `cron` 的人**发邮件（在 GitHub 的 Settings → Notifications → Actions 里要开着）。手动问一次：Actions 页 → uptime → Run workflow。它的局限：GitHub 忙的时候会晚、偶尔会漏；仓库 60 天没有提交，定时会被自动关掉；只有合并进 main 才生效；仓库改成私有后每月要用掉约 3000 分钟，会超出免费额度。要更快、能打电话的，另外用一个外部监控盯同一个地址，两样不冲突。
- **App 出错、接口出错、后台任务失败**：管理后台"App 崩溃"页，要人去看，发版后头两天每天看一眼。App 自己的出错要新 App（[#317](https://github.com/Szitii/011120/pull/317)）发出去才会报上来。手机系统直接关掉 App 的（内存不够、原生代码崩溃、卡死）不在这一页，要看 App Store Connect 和 Play 管理中心。
- **备份没做成**：维护者电脑上弹通知，`~/GE/011120-backups/daily.log` 有原因。
- **备份停了**（电脑一直没开、定时任务没了，这时没有通知）：每次备份成功都会在数据库里记一笔，满两天没有新的，主管打开管理后台任何一页，顶上都有一行红字。在维护者电脑上运行 `setup-mac.sh --check` 也会说。
- **要自己去看的**，每周一次：数据库快满（管理后台"系统"页有进度条，免费版 500 MB）、流量和存储用量（Supabase 后台 Usage）、模型厂商欠费（管理后台"模型与额度"页有余额）。

## 出事了先看哪里

1. 打开 `https://companion-social-api.fly.dev/healthz`。没有回答：`fly status -a companion-social-api` 看机器，`fly logs` 看原因。`"database":"DOWN"`：看 Supabase 后台这个项目是不是暂停了、超了用量，和 status.supabase.com。`"database":"READ_ONLY"`：数据库能读不能写，多半是空间满了；用户还能打开 App 看聊天，发消息、改设置、导出都会提示暂时不可用。到 Supabase 后台升级或清出空间，恢复以后不用重启。
2. 刚部署过，并且 `/healthz` 回答的已经是新的版本号（或者部署脚本说了"部署完成"）：先[退回上一个版本](#退回上一个版本)，再找原因。回答的还是旧版本号：新版本没有换上去，不用退，看部署脚本停在哪一句。
3. `"signIn":"DOWN"`：服务器问不到 Supabase 的登录服务（最多每 30 秒问一次），这时每个请求都回 503。看 status.supabase.com；那边正常，就查 Fly 里的 `SUPABASE_URL` 和 `SUPABASE_PUBLISHABLE_KEY` 是不是填错了、旧钥匙是不是停用了。钥匙不对时用户不会被踢下线，改对就恢复。
4. `"model":"DOWN"`：平台模型的厂商连着三次没有好好回答，用户发消息会显示没回成。`fly logs -a companion-social-api` 搜 `fault`：`HTTP_401` 是 Key 失效，`HTTP_402` 是没钱了，`HTTP_429` 是限流，5xx、`TIMEOUT`、`NETWORK` 是厂商那边的事。换 Key、换模型在管理后台"模型与额度"页。要有人再聊一句、答好了，才变回 `UP`。
5. `/healthz` 都是好的，但所有人都用不了，或者用户报来一个编号：`fly logs -a companion-social-api`，搜 `api_error`。接口每回一次 500 或 503 有一行（功能自己说用不了的没有，比如 `VOICE_UNAVAILABLE`、`WEATHER_UNAVAILABLE`）；数据库因为约束或缺授权而拒绝的 400、403 也有（多半是迁移漏改了什么）。`traceId` 是给用户的编号，`route` 是哪个接口，`kind`、`code`、`sqlState`、`message` 是原因，`at` 是出错的数据库函数或代码位置。同一个原因的 503 每分钟最多写 20 行，`leftOut` 是上一分钟少写了几行。常见的 `sqlState`：`57014` 一条语句超过 10 秒，`42883` 函数不存在，`42501` 没有授权，`25006` 数据库只读，`53300` 连接数超了；没有 `sqlState` 而 `message` 是 `timeout exceeded when trying to connect`，是我们自己的连接池等满了 5 秒。

## 备份和恢复

Supabase 免费版**没有自动备份**（付费的 Pro 版每天备份数据库、留 7 天，也不含图片文件）。现在的数据备份是 `backup.sh` 做的：

- 维护者的电脑每天 20:00（它自己的时钟）做一次，文件名带 `daily`。电脑睡着时醒来补跑，关机的那天没有。连不上时每分钟再试一次、一共 5 次，还不行就弹一条通知；每次的结果记在 `~/GE/011120-backups/daily.log`。
- 每次部署、执行迁移之前自动做一次，放在同一个目录，文件名带 `before-<版本>`。也可以随时单独做：`ADMIN_DB=… bash backend/scripts/backup.sh ~/GE/011120-backups`。
- 备份里有：我们自己的三个 schema（`public`、`companion_private`、`companion_admin`）的结构和数据，加上 Supabase 的 `auth`（登录账号）和 `storage`（图片的登记）。**图片文件本身不在里面**，见下面的"图片的备份"。
- 超过 30 天的旧备份在新备份成功后自动删除（用户删号后，他的数据最多在备份里再留 30 天）。

每天那一次是 macOS 的定时任务 `local.011120.backup`，它运行 `~/GE/011120-backup.sh`（内容在仓库的 `scripts/maintainer/011120-backup.sh`）。脚本和任务文件 `~/Library/LaunchAgents/local.011120.backup.plist` 都由 `scripts/maintainer/setup-mac.sh` 装上：电脑上有了 `~/.011120-password` 它才装，装上就立刻跑一次。手动立刻跑一次：`launchctl kickstart gui/$(id -u)/local.011120.backup`。停用：`launchctl bootout gui/$(id -u)/local.011120.backup`。

### 备份是加密的，钥匙要存两处

备份里是用户的聊天、记忆和账号，所以边导出边加密，明文不落盘，文件名以 `.dump.enc` 结尾。钥匙是 `~/.011120-backup-key`（一行随机字符，`setup-mac.sh` 第一次运行时生成；脚本从不显示它）。

**没有这把钥匙，备份谁也打不开，等于没有。** 所以它必须在这台电脑以外还有一份：

1. `pbcopy < ~/.011120-backup-key`，粘贴进密码管理器，条目写明"011120 备份的钥匙"；再 `pbcopy < /dev/null` 清掉剪贴板。不放进聊天软件、邮件、仓库，也不要和备份放在同一个网盘里（那样等于没加密）。
2. 最好第二个能管线上的人也有一份。

- 钥匙不见了时，脚本不备份、弹通知，不会悄悄换一把新的：把另存的那份放回原处，权限设成 600。
- 换钥匙没有专门的命令，一般也不需要。怀疑泄露时，把旧钥匙和用它加密的东西挪开，生成新的，再把旧的数据库备份放回去（没有备份图片就跳过第四行）：

   ```sh
   mkdir -m 700 ~/GE/011120-old-key
   mv ~/.011120-backup-key ~/GE/011120-old-key/
   mv ~/GE/011120-backups/data-*.dump.enc ~/GE/011120-old-key/
   mv ~/GE/011120-media ~/GE/011120-old-key/
   bash ~/GE/011120/scripts/maintainer/setup-mac.sh
   mv ~/GE/011120-old-key/data-*.dump.enc ~/GE/011120-backups/
   ```

   新钥匙照上面第 1 步另存一份，再手动跑一次每天的备份。然后：
   - 旧的数据库备份照样满 30 天自动删除。这期间要打开它们，在恢复或演练的命令前面加 `BACKUP_KEY_FILE=~/GE/011120-old-key/.011120-backup-key`。30 天后删掉 `~/GE/011120-old-key`。
   - 图片会用新钥匙全部重新下载一遍，算进当月的流量。日志里有"图片备份完成"以后，马上删掉 `~/GE/011120-old-key/011120-media`：里面有用户已经删掉的图片，不会自动清理。
   - 放第二份备份的文件夹里，旧的 `.dump.enc` 也是用旧钥匙加密的：新的一份放进去以后，把旧的删掉。
- 没加密的备份（`.dump`）照样能恢复，也只留 30 天。
- 这台电脑上没有钥匙时，部署会停下，说缺钥匙。每天的备份分两种：装过新脚本的停下来弹通知；没装过的照做一份不加密的，每次弹通知提醒。都是把 `~/GE/011120` 更新到最新的 main、再运行一次 `setup-mac.sh` 就好。
- 手工打开一个备份：`openssl enc -d -aes-256-cbc -md sha256 -pbkdf2 -iter 600000 -pass file:$HOME/.011120-backup-key -in <文件> | pg_restore --list`。

### 第二个地方也放一份

备份只在一台电脑上时，电脑坏了备份也没了。选一个文件夹，每次备份成功后把加密的文件再放一份进去（同步盘的文件夹、外接硬盘都行，那里也只留 30 天）。第一行里换成你选的文件夹，最后一行立刻跑一次：

```sh
echo "$HOME/Library/Mobile Documents/com~apple~CloudDocs/011120-backups" > ~/.011120-backup-copy-dir
mkdir -p "$(cat ~/.011120-backup-copy-dir)"
launchctl kickstart gui/$(id -u)/local.011120.backup
```

过一两分钟运行 `tail -3 ~/GE/011120-backups/daily.log`，应该有"第二份：…"。

第一次放进同步盘或外接硬盘时，macOS 可能弹窗问允不允许 `bash` 访问，点允许；没弹窗而日志里说"第二份没有放成"时，到"系统设置 → 隐私与安全性 → 文件与文件夹（或完全磁盘访问权限）"里给 `/bin/bash` 打开。文件夹不在（硬盘没插）不算备份失败，连着 7 天没放成才弹通知。没加密的备份不会放过去。不要了就删掉 `~/.011120-backup-copy-dir`。选同步盘等于把（加密的）用户数据放到那家公司的服务器上，而隐私政策写的是备份放在我们团队自己的设备上：**先改隐私政策第 2 节（`contracts/legal.ts`）并把版本加一，再放同步盘**。外接硬盘不用改。

### 图片的备份

聊天图片、动态配图、上传的头像在 Supabase 存储的 `media` 桶里，哪个套餐都不自动备份它们。`backup-media.ts` 把它们抄到 `~/GE/011120-media/`：只下载还没有的，中途断了下次接着来；每个文件单独加密（用同一把 `~/.011120-backup-key`）；用户删掉的图片在这里再留 30 天。**放好存储的钥匙以后，每天的备份会顺带做它；没有钥匙就不做。**

1. Supabase 后台 → Storage → 左边 Configuration 里的 **S3**：打开"S3 protocol connection"，记下 Endpoint 和 Region。同一页 Access keys → **New access key**，名字写 `media-backup`。它给出 Access key ID 和 Secret access key，**Secret 只显示这一次**。
2. 存成 `~/.011120-media-key`。在终端运行下面第一行，粘贴四行内容，按 Ctrl+D（这样不会进命令历史）：

   ```sh
   (umask 077; cat > ~/.011120-media-key)
   ```

   ```
   ENDPOINT=https://<项目 ref>.storage.supabase.co/storage/v1/s3
   REGION=ap-northeast-1
   ACCESS_KEY_ID=…
   SECRET_ACCESS_KEY=…
   ```
3. 先手动跑一次，看它说"图片备份完成"：`cd ~/GE/011120 && node --experimental-strip-types backend/scripts/backup-media.ts ~/GE/011120-media`。

为什么用这把钥匙：后台能建的钥匙里它的权限最小，只管存储，碰不到数据库和登录账号；要停用，在同一页删掉它，不影响别的。它做不到只读（Supabase 没有只读的 S3 钥匙），也不受存储规则限制，所以按密钥对待：不进仓库、不贴聊天。**不要用** Secret key（`sb_secret_…`）或 `service_role`，那两把能动所有数据。

隐私政策已经写明图片也会备份、备份里最多再留 30 天（`contracts/legal.ts` 第 2、8 节），开始备份图片不用再改它。

第一次会把全部图片下载一遍，算进 Supabase 每月的流出流量（免费版 5 GB）；以后每天只有新增的。看里面有什么：`… backup-media.ts --extract ~/GE/011120-media <一个空文件夹>`（解出来的是没加密的，看完删掉）。

### 演练恢复：每个月一次

```sh
cd ~/GE/011120 && bash backend/scripts/restore-drill.sh
```

它拿最新的备份，在本机起一个临时的 PostgreSQL 17，做成新 Supabase 项目的样子，走一遍下面"真的恢复"用的同一个脚本，检查完全部删掉，几十秒。不连线上。最后一行是"演练通过"才算数；它逐项检查：每张表的行数和备份一致、函数一个不少、外键没有落空、在用的账号都有登录账号、API 用的角色能替用户读到数据、图片的主人能写回去。几分钟都没有动静就按 Ctrl+C 再来一次，临时的库会跟着删掉。

本机这一套按 Supabase 的样子建（`postgres` 不是超级用户，`auth`、`storage` 归别人管），但不是它本身。所以也要在真的 Supabase 上练一次：用一个空的免费项目照下面**只做第 1 到 4 步**（第 5 步会把线上换到新项目；第 4 步之前把 `~/.011120-media-key` 另存一份，练完放回去），把遇到的问题写回这里。名额不够就先删掉试用环境的那个，做完再建回来。演练时恢复进去的是真实用户的数据：做完立刻删掉那个项目。

### 真的恢复：搬到一个新的 Supabase 项目

用脚本做，不要自己用 `pg_restore --data-only` 往建好的结构里灌：家机和家机身份两张表互相引用，按什么顺序灌都被外键拦下，迁移自己放进去的初始数据又和备份冲突。

1. 新建 Supabase 项目，照"从零搭一套"第 1 步设置。**不要执行迁移，不要建用户**：脚本只往空项目里恢复，看到里面有东西就停下。把它的 Session pooler 管理员连接串存进 `~/.011120-new-password`（权限 600，一行；这样不会进命令历史）。
2. 把仓库更新到最新的 main，然后：

   ```sh
   TARGET_DB="$(grep -m1 '^postgres' ~/.011120-new-password)" bash backend/scripts/restore.sh ~/GE/011120-backups/<最新的备份>
   ```

   它把结构建到备份那天的样子，灌数据，检查，再补上更新的迁移。中途出错就停：数据是一个事务，要么全进要么全不进。重来要用另一个空项目：把刚才新建的那个（不是线上的）删掉，再建一个，把新的连接串存进 `~/.011120-new-password`。在 SQL Editor 里删 schema 不够，存储那边的规则删不干净。
3. 建登录角色：`companion_api_login`（见"连接和密码"和"从零搭一套"第 3 步）和每个管理员的账号（`ADMIN_CONSOLE.md`）。角色和密码不在备份里。最高控制人和授权也不跟着过来：用 `TARGET_DB` 那个连接串当 `ADMIN_DB` 再运行一次 `backend/scripts/data-controller.sh`，然后在"数据处理"页重新授权。没做之前谁也打不开那一页。
4. 图片：给新项目建一把存储的钥匙，写进 `~/.011120-media-key`，然后

   ```sh
   node --experimental-strip-types backend/scripts/backup-media.ts --put-back ~/GE/011120-media
   TARGET_DB="$(grep -m1 '^postgres' ~/.011120-new-password)" bash backend/scripts/restore.sh --media-owners ~/GE/011120-backups/<同一个备份>
   ```

   第一条要一直运行到它说"全部放回去了"。在那之前每天的图片备份不做事，只弹通知：它会把还没放回去的图当成用户删掉的。它说"解不开"的文件是坏的，救不回来，挪出 `~/GE/011120-media` 再运行。第二条写回每张图是谁传的，否则头像和聊天图片本人也看不到。
5. 换地址：Fly 上的 `DATABASE_URL`、`SUPABASE_URL`、`SUPABASE_PUBLISHABLE_KEY`；管理后台的 `ADMIN_OPERATORS` 和 `ADMIN_MEDIA_REVIEWER`；App 的 `frontend/.env.example`（要发新版 App）。`CONNECTION_SECRET_KEY` 必须是原来那把，否则主人存的模型 Key 解不开。这台电脑上也要换：`mv ~/.011120-new-password ~/.011120-password`，不换的话每天的备份和以后的部署还连着旧项目。换完手动跑一次备份，看它成功。
6. 所有人要重新登录一次，邮箱和密码不变。

只想找回某张表、某个人的数据时，不用恢复到线上：照 `restore-drill.sh` 的做法恢复到本机再查，或者 `openssl … | pg_restore --data-only --table=<表名> --file=-`。

## 连接和密码

- `$ADMIN_DB`：Supabase 管理员（`postgres`）的 Session pooler 连接串，存在维护者电脑的 `~/.011120-password`（权限 600），不进仓库、不贴聊天。用 Session pooler 是因为直连地址只有 IPv6。
- API 服务器用专用登录 `companion_api_login`：`noinherit`，只是 `companion_api` 的成员，自己什么都读不到，服务器每个事务里 `set local role companion_api`（见迁移 0036）。密码随机生成，只存在 Fly 的 secrets 里，没人知道；要换就重新生成一个，用 `alter role companion_api_login password '<SCRAM 校验值>'` 改，再 `fly secrets set DATABASE_URL=...`。传 SCRAM 校验值而不是明文，Supabase 日志里就不会有密码。
- 脚本不把连接串放进命令的参数里（`ps` 看得到参数），而是拆进环境变量再调用 `psql` 和 `pg_dump`。手工连库时也这样：`. backend/scripts/ops-lib.sh; use_database "$ADMIN_DB"; psql`。
- Fly secrets：`DATABASE_URL`（用户名写成 `companion_api_login.<项目 ref>`，走 Session pooler）、`SUPABASE_URL`、`SUPABASE_PUBLISHABLE_KEY`、`CONNECTION_SECRET_KEY`，还有语音的 `MINIMAX_API_KEY` 和当兜底的模型 Key。

### 连数据库的这一段要加密

App 到 API 走 HTTPS，由 Fly 强制（`fly.toml` 的 `force_https`）。API 服务器和管理后台到数据库这一段由连接串末尾的参数决定，写成这样：

```
postgresql://…/postgres?sslmode=verify-full&sslrootcert=/app/backend/config/supabase-ca.crt
```

意思是一定加密，并且核对对方真的是 Supabase。两个参数都要：node-postgres 认它们的规矩和 `psql` 不一样，而 Supabase 的证书是它自己的机构签的，不给它证书就连不上。

新搭一套、换连接串、换项目时按这个顺序设，先在试用环境走一遍（顺序反了会断线）：

1. Supabase 后台 → Database → Settings → SSL Configuration 下载证书，放进仓库 `backend/config/supabase-ca.crt`（它是公开的证书，不是密钥；镜像会带上这个目录），合并、部署。
2. 设 `DATABASE_URL` 和 `ADMIN_OPERATORS` 里的每一条，末尾都带上这两个参数。看 `/healthz` 的 `database` 是不是 `UP`、管理后台打不打得开；不对就把原来的那条设回去。
3. 两边都好了，再打开同一页的 "Enforce SSL on incoming connections"：从此没加密的连接一律连不上。打开的那一刻所有连接会断开重连一次。

检查 API 服务器用的是哪一种（只显示问号后面的参数，不显示密码），应该回答上面那两个参数：

```sh
fly ssh console -a companion-social-api -C 'node -p new(URL)(process.env.DATABASE_URL).search'
```

维护者电脑上的脚本认得同样的参数：在 `~/.011120-password` 的连接串末尾加 `?sslmode=verify-full&sslrootcert=<证书在这台电脑上的位置>`。

## 换一台电脑

部署和备份靠维护者电脑上几样不在仓库里的东西。换电脑是下面四步，**新电脑能备份、看得到 Fly 之后再清旧电脑**。交给 Claude 做时，让它先读这一节。

1. **旧电脑：打包**。没推送的分支先推上去，然后：

   ```sh
   bash ~/GE/011120/scripts/maintainer/pack.sh
   ```

   它把要带走的东西（见下表）打成一个加密的文件 `~/GE/011120-migration-….enc`，密码在弹出的窗口里设。用隔空投送或 U 盘传到新电脑，不经过聊天软件和网盘。

2. **新电脑（Mac）：取仓库，再一条一条运行三个脚本**：解开传过来的包、放回原位；装工具和依赖、建部署用的仓库、装每天的备份并跑一次；登录 GitHub 和 Fly、打开 Tailscale。不需要管理员密码，三个脚本都可以重复运行：

   ```sh
   git clone https://github.com/Szitii/011120.git ~/GE/011120
   bash ~/GE/011120/scripts/maintainer/unpack.sh
   bash ~/GE/011120/scripts/maintainer/setup-mac.sh
   bash ~/GE/011120/scripts/maintainer/setup-mac.sh --login
   ```

   仓库必须在 `~/GE/011120`。`setup-mac.sh` 缺什么补什么，最后列出还要人做的事。登录要人在浏览器里点确认；Tailscale 要人在它的窗口里允许添加 VPN 配置，再用管理员名单里的账号登录。

3. **确认**：`bash ~/GE/011120/scripts/maintainer/setup-mac.sh --check` 没有 ✗，并且 `~/GE/011120-backups/daily.log` 最后有"备份完成"。前者说明工具、登录都在，Fly 看得到机器（能部署）；后者说明数据库密码和 `pg_dump` 都对。

4. **清旧电脑**：`launchctl bootout gui/$(id -u)/local.011120.backup`，删掉 `~/Library/LaunchAgents/local.011120.backup.plist`、`~/.011120-*`、`~/GE/011120-backups/` 和两台电脑上的 `011120-migration-….enc`；`fly auth logout`、`gh auth logout`；在 Tailscale 后台移除这台设备。

带走的东西：

| 东西 | 干什么用 | 丢了会怎样 |
|---|---|---|
| `~/.011120-password` | 数据库管理员的连接串。每天的备份、部署前的备份和迁移都靠它连线上数据库 | 能补：在 Supabase 后台重设 `postgres` 的密码，把新的连接串写进这个文件。补上之前不能备份、不能部署 |
| `~/.011120-backup-key` | 加密备份的钥匙。另一份应该在密码管理器里 | **补不了**：两份都没了，所有加密的备份都打不开 |
| `~/.011120-backup-copy-dir`、`~/.011120-media-key`（有的话） | 第二份备份放在哪个文件夹；备份图片用的存储钥匙 | 能补：重新写一行；到 Supabase 后台重新建一把 |
| `~/.011120-connection-key` | `CONNECTION_SECRET_KEY` 的留底。线上服务器用这把钥匙加密主人存的模型 Key 和工具令牌，平时用的是 Fly 里那一份 | **补不了**。Fly 里那一份也没了的时候（比如重建服务器），这些 Key 和令牌都解不开 |
| `~/GE/011120-backups/` | 最近 30 天每天一份的线上数据备份。Supabase 免费版没有自动备份，这是唯一的备份 | 新电脑会接着每天备份，但换电脑之前那些天就恢复不回去了 |
| Claude 的笔记 | Claude 在旧电脑上为这个项目记的东西。解包后放在 `~/GE/011120-claude-notes-from-old-mac/`，让新电脑上的 Claude 读一遍 | 不影响运行，Claude 要重新熟悉 |

图片的备份 `~/GE/011120-media/` 不打包：太大，新电脑上会重新下载；用户最近 30 天删掉的那些不会再有。

`setup-mac.sh` 装的工具：Node 24（用 nvm）；PostgreSQL 17 的 `psql`、`pg_dump`、`pg_restore`（Postgres.app，装在别处时改 `scripts/maintainer/` 里两个 `011120-*.sh` 的 `PATH`）；`fly`；`gh`；Tailscale（管理后台只在 Tailscale 里打得开）。新电脑不是 Mac 时照着这个脚本手动装，定时用 cron（`0 20 * * * bash ~/GE/011120-backup.sh >> ~/GE/011120-backups/daily.log 2>&1`），备份脚本最后弹通知的那一行换成那台机器能用的办法。

## 从零搭一套（记录这次的步骤）

1. Supabase 新建项目，地区东京；建项目时 Data access 三项都不勾（Data API 不用：App 只用 Supabase 登录，数据都走我们的 API）。Authentication 里关掉公开注册和匿名登录。
2. `ADMIN_DB='<新项目的管理员连接串>' bash backend/scripts/migrate.sh --from-zero`：按顺序执行全部迁移，任何一个出错就停。不要执行 `backend/db-tests/` 里的文件。（要把备份恢复进去时跳过这一步，见"真的恢复"。）
3. 建 `companion_api_login`（见上），`grant companion_api to companion_api_login`。
4. `fly apps create companion-social-api`，`fly secrets import`（从标准输入读，密码不出现在命令里；连接串的末尾照"连数据库的这一段要加密"），`fly deploy --ha=false`。
5. 检查：`/healthz` 返回 `{"ok":true,"mode":"supabase-auth","version":"…","database":"UP","signIn":"UP","model":"UP"}`；不带登录调用接口返回 401。

## GitHub 上的规矩

仓库是公开的。每个 PR 自动跑 `.github/workflows/ci.yml`。**现在 GitHub 上只有 `domain` 和 `postgres-contract` 两项**，其余几项的流程文件还没推上去（脚本都在仓库里）；定时检查线上的 `uptime.yml` 也是。推上去以后就是这样：

| 检查 | 查什么 |
|---|---|
| `app-ui` | 在真的 Chrome 里把 App 点一遍（220 条流程，`frontend/e2e/`）：先对着扮演的接口，再把其中 13 条对着真的开发接口和数据库跑；网页版的镜像能不能构建 |
| `domain` | 后端、连接器和前端的类型、测试、接口说明；依赖的已知漏洞（App 的只拦高危以上，放行名单和原因在 `scripts/ci/audit-app.mjs`）；App 依赖的许可（换了依赖先跑 `npm run licences --prefix frontend`，把 `frontend/src/settings/licences.json` 一起提交）；iOS、Android、网页三种打包 |
| `secrets` | 文件和这个 PR 的每个提交里有没有像密钥的东西 |
| `image` | 两个服务器镜像能不能构建、启动时缺不缺文件 |
| `postgres-contract` | 从零执行全部迁移；每个函数、每张表的权限；拿别人的编号调用每个函数；数据库测试，和测试里的真实回答对不对得上 OpenAPI；`backend/supabase/current/` 是不是最新 |
| `postgres-upgrade` | 从线上那一版（最新的版本标签）开始，在有数据的库上执行之后的全部新迁移，合并了还没上线的也算；那一版的服务器在新结构上还能不能用；停在任意两个迁移中间时，有没有函数用到后面才有的函数；结构和从零建的一不一样。改动或删掉已经上线的迁移会在这里失败：写一个新的。合并了还没上线的可以改，改完本地的开发库和试用环境要重建。**只要 `migrate.sh` 在线上跑过，就算那次部署后来没成功、还没有版本标签，也不能再改**：线上只认文件名，改了不会再执行，也不会提醒 |
| `backup-restore` | 备份、加密、清理和整个恢复，用编的数据；迁移碰上正被占着的表时会不会停下 |

要让检查红着的 PR 合并不了，靠分支保护。只有仓库所有者（Szitii）能设，两分钟。**现在只能把 `domain` 和 `postgres-contract` 设成必须**：别的几项还没推上来，设了就永远等不到结果，所有 PR 都合并不了。推上来、在某个 PR 上跑过一次以后，再加后面几项：

1. 仓库 Settings → Branches → Add branch protection rule（或 Add classic branch protection rule），Branch name pattern 填 `main`。
2. 勾 **Require a pull request before merging**，去掉它下面的 Require approvals。（现在每一侧只有一个人，自己批准不了自己；要求批准等于谁也合并不了。）
3. 勾 **Require status checks to pass before merging**，搜索并加上 `domain`、`postgres-contract`；流程文件推上来以后再加 `secrets`、`image`、`postgres-upgrade`（在某个 PR 上跑过一次才搜得到）。
   `app-ui` 和 `backup-restore` 刚加上，还没有在 GitHub 上跑过，先不设成必须；跑稳了再加。
4. 勾 **Do not allow bypassing the above settings**，Create。
5. 顺手：Settings → Advanced Security（以前叫 Code security）→ Secret Protection 和 **Push protection** 都打开。公开仓库免费，像密钥的东西推都推不上来。
6. 同一页 → **Dependabot alerts** 和 **Dependabot security updates** 都打开，也免费。依赖出了新的漏洞时，GitHub 会发提醒并自己开一个修它的 PR，不用等到有人改代码。

用命令做 1–4（要用所有者的账号登录 `gh`；流程文件推上来、跑过以后，在 `contexts` 里加上 `"secrets", "image", "postgres-upgrade"` 再运行一次）：

```sh
gh api -X PUT repos/Szitii/011120/branches/main/protection --input - <<'JSON'
{"required_status_checks": {"strict": false, "contexts": ["domain", "postgres-contract"]},
 "enforce_admins": true, "required_pull_request_reviews": {"required_approving_review_count": 0}, "restrictions": null,
 "allow_force_pushes": false, "allow_deletions": false}
JSON
```

看设好了没有：`gh api repos/Szitii/011120/branches/main --jq .protected`。真有急事要绕过时，所有者临时去掉第 4 步那个勾，合并完再勾上。部署脚本推版本标签不受影响。

`.github/CODEOWNERS` 写着哪个目录归谁：PR 动到对方的目录时，GitHub 自动请对方看。

**依赖的新版本**：照 `.github/dependabot.yml`，GitHub 每周看一次，有新版本就开 PR：根目录的 npm 包一个，镜像的每样一个。App 的包要跟着 Expo 一起升，所以只开修漏洞的。照平常的 PR 看，检查绿了再合并；`pg`、Claude SDK 和历法库的版本由测试锁着，要在那个 PR 里一起改 `backend/test/persistence-contract.test.ts`。`@types/node` 的大版本跟着镜像里的 Node 走，Dependabot 不提它，换 Node 大版本时一起改。

三个镜像用的版本都写死，同一个提交构建两次才是同一个东西：Node 在 `Dockerfile`、`Dockerfile.admin` 和 `Dockerfile.web`（两处），要一起改，测试会查；安装包用的在 `frontend/eas.json`，测试不查，也要一起改；Tailscale 在 `Dockerfile.admin`。Node 只自动开小版本的 PR，换大版本由人决定。

## Fly 的花费

目标是每月用量不超过免费套餐的 5 美元。超过以后整月从头计费，见 [Fly 的说明](https://docs.fly.io/about/free-plan)。看这个月用了多少：`fly billing usage -o personal --by app`。

- **API 服务器**：256 MB，常开，每月约 3 美元。平时占约 170 MB，另有 512 MB 备用内存（硬盘上的，慢）。
- **管理后台**：平时停着，用时再开，每天最好不超过 12 小时。开和停见 `ADMIN_CONSOLE.md` 的"平时用"。
- 免费套餐最多 3 台机器，部署 API 时会临时多一台。

**内存不够了怎么看**：`fly machine status <机器编号> -a companion-social-api` 的事件里有 `oom_killed=true`，或者日志里经常有 `export_too_much`、`SERVICE_UNAVAILABLE`。这时把 `fly.toml` 的 `memory` 改回 `512mb` 再部署，每月多约 2 美元，会超出免费额度。

## 说明

- 机器设为永不休眠：聊天回复在请求返回之后才在后台生成，休眠会把它掐断。
- 现在只开一台。代码可以多台同时跑：谁来写一条回复、一篇日记、发一条推送，都由数据库里的"认领"决定，两台不会写两遍（每次部署新旧两台就并排跑一小会儿）。要抗住一台机器出故障，**先**在 Supabase 后台把连接池的 Pool Size 调到 30，**再** `fly scale count 2 -a companion-social-api`（每月多几美元）。次序不能反：每台服务器最多用 7 条数据库连接，Supabase 的 Session pooler 默认给一个登录最多 15 条，而每次部署新旧并排，两台会有一会儿是四台、最多 28 条。不够时新机器连不上数据库，部署会失败，用户会看到"服务暂时不可用"。以后每多一台，Pool Size 再加 14。只存在单台机器内存里的东西有：每个主人 10 分钟 10 次的"测试连接"限制、本地 Agent 同一时间一个长轮询的限制、请求太多时的限流、天气和音色试听的缓存；两台时这些各算各的，不影响正确性。
- Supabase 把 pgcrypto 装在 `extensions` schema，迁移里不要写 `public.digest`，用内置的 `sha256(convert_to(x,'UTF8'))`。本地测试环境（`backend/db-tests/bootstrap.sql`）也照这样装，写错会在测试里报错。
- 重新部署时手上的事：服务器收到停止信号后不再接新请求，定时任务也不再开始新的；正在回答的请求（问的人已经断开的也算）、正在写的回复、提醒、日记、动态和推送都先做完、存好再退出，最多等 50 秒（`fly.toml` 的 `kill_timeout` 是 60 秒，留 10 秒收尾）。平时几秒就退出；有本地 Agent 在等消息时最多多等 20 秒。日志里留一行 `Mobile API going down …`，写着有没有全做完、用了多久。没做完的回复不会丢：两分钟后 App 再取这个会话时，由新服务器重新生成。
