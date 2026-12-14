# 部署：Supabase 东京 + Fly.io 东京

2026-11-23 上线。数据库和登录：Supabase 托管，东京（`ap-northeast-1`）。API 服务器：Fly.io 应用 `companion-social-api`，东京（`nrt`），地址 `https://companion-social-api.fly.dev`。管理后台：Fly.io 应用 `companion-social-admin`，只在 Tailscale 网络里能打开（见 `ADMIN_CONSOLE.md`）。

## 平时要做的

**发新版本**：在维护者电脑上运行 `bash ~/GE/011120-deploy.sh`。它只做两件事：把部署专用的那份仓库对齐到 GitHub 的 main，然后运行仓库里的 `backend/scripts/deploy.sh`。后者的顺序，任何一步出错就停下：

1. 确认要部署的就是 GitHub 的 main、版本号没有被别的提交用过（到这里什么都还没动）。
2. 备份线上数据库（`backend/scripts/backup.sh`，见下面的"备份和恢复"）。
3. 补执行还没执行的迁移（`backend/scripts/migrate.sh`）。
4. `fly deploy`。新服务器先在旧的旁边启动，`/healthz` 说它起来了、连得上数据库，请求才切过去，然后旧的停掉（`fly.toml` 里的 `bluegreen`）：App 感觉不到中断；启动不了的版本不会顶掉正在跑的版本。
5. 确认线上回答的是这个版本、数据库是 `UP`，给这次的提交打版本标签。

`~/GE/011120-deploy.sh` 不在仓库里（它知道密码文件在哪），内容就是：

```sh
#!/usr/bin/env bash
set -euo pipefail
D=~/GE/011120-deploy                      # 部署专用的一份仓库，永远停在 origin/main
git -C "$D" fetch -q origin && git -C "$D" checkout -q --detach origin/main
export PATH="/Applications/Postgres.app/Contents/Versions/17/bin:$PATH"   # psql、pg_dump
ADMIN_DB="$(grep -m1 '^postgres' ~/.011120-password)" BACKUP_DIR=~/GE/011120-backups FLY=~/.fly/bin/fly \
  exec bash "$D/backend/scripts/deploy.sh"
```

镜像在 Fly 的服务器上构建，本机不需要 Docker。看日志：`fly logs -a companion-social-api`。

**服务器好不好**：`https://companion-social-api.fly.dev/healthz` 返回 `{"ok":true,"mode":"supabase-auth","version":"…","database":"UP"}`。`database` 是服务器刚才问数据库有没有回答（最多每 5 秒问一次）。数据库连续 90 秒没回答，或者服务器刚启动还从没连上过，`ok` 变成 `false`、状态码 503，Fly 就不再把请求交给这台机器。外面的监控（比如免费的 UptimeRobot）盯这个地址就够了：现在没有任何告警，服务器挂了要等有人发现。

**版本号**：只有根目录 `package.json` 的 `version` 一处（`0.批次.修补`）。每次部署前在要部署的 PR 里改大一号：一批新功能加中间那位（`0.3.0`），只修问题加最后一位（`0.2.1`）。改法：`npm version 0.3.0 --no-git-tag-version`（会一起改 `package-lock.json`）。线上的版本号在 `/healthz`、`GET /v0/features` 的 `version` 和管理后台左下角。部署脚本成功后给这次的提交打标签 `v0.3.0` 并推到 GitHub；同一个版本号已经打在别的提交上时脚本会停下，提醒先改版本号。更新了什么：看两个标签之间的 PR 标题（GitHub 上 `compare/v0.2.0...v0.3.0`），不另写更新日志。环境变量 `MIN_APP_VERSION`（可选，比如 `0.3.0`）会出现在 `GET /v0/features` 里，App 比它旧时可以提示更新，服务器不拒绝旧 App。

**家机为什么只回了文字**：每轮回复在日志里留一行 `{"event":"chat_reply",...}`（只有编号、渠道、耗时和结果，没有正文）。用 `fly logs -a companion-social-api | grep chat_reply` 找到那一轮的 `replyId`，看 `voice`：每条消息一个结果。`SPOKEN` 已合成；`NO_VOICE` 主人没选音色；`VOICE_UNAVAILABLE` 选的音色这台服务器合成不了（音色表里没有，或没有语音密钥）；`NO_MARK` 模型自己选了打字；`MERGED` 超过三行被并成一条；`REDACTED` 安全扫描改过；`TOO_LONG` 超过 120 字；`OVER_LIMIT` 今天的语音条数用完；`LIMIT_UNKNOWN` 没查到剩余条数；`SPEECH_TIMEOUT`、`SPEECH_FAILED_…` 是语音供应商超时或失败（后面是它的状态码）。`stored` 为 false 而 `voice` 里有 `SPOKEN`：合成了但回复没存下来。`channel` 是 PLATFORM、BYOK 或 EXTERNAL。

**家机为什么自己发了消息**：同一行 `chat_reply` 里的 `replyTo` 是这一轮在回应谁。`OWNER`、`COMPANION` 是平常的回复；`SELF` 是主人打开了"主动找你"、家机自己找主人；`REMINDER` 是到点提醒。`SELF` 的 `outcome` 是 `PASSED` 表示家机决定不说（或者出了错，主动发的消息出错时不显示任何东西）。两件事各有一个定时检查，互不耽误：提醒每 1 分钟查一次（环境变量 `REMINDER_SCHEDULER_MINUTES`），主动找主人每 5 分钟查一次（`REACH_SCHEDULER_MINUTES`）。**要停用请关管理台里的功能开关"家机主动找主人"**，不要把这两个变量设成 0：设成 0 只是不再检查，家机在聊天里照样会答应主人设提醒，却没有人去发。

**家机自己的生活**：每 10 分钟查一次哪些家机今天的生活该写了（环境变量 `LIFE_SCHEDULER_MINUTES`，设成 0 不再查）。要停用请关管理台里的功能开关"家机自己的生活"。写失败会在日志里留一行 `Background day of its own life for … failed`，一小时后再试。

**家机有没有联网搜**：`chat_reply` 那一行的 `web`。`OFF` 这次没给模型联网（开关关着、不是回答主人、或者模型不支持）；数字是搜了几次；`REFUSED` 是模型厂商不接受搜索工具，回复是不联网写出来的（见 `CHAT_MODELS.md` 的"联网搜索"）。

**家机这次记了什么**：每次提炼长期记忆在日志里留一行 `{"event":"chat_memory",...}`（没有记忆的内容）。`outcome` 是 `DONE` 或 `FAILED`；`kept` 是模型给出、并通过安全扫描的句数；`added` 是新增的条数，`replaced` 是替换掉旧记忆的条数。`kept` 比 `added + replaced` 多，说明有一句和已有的记忆一字不差，或者 200 条满了放不下。没到次数、主人关了自动记忆时不留这一行。

**新迁移**：从 `202611270069` 起，每个迁移执行完会把自己的文件名写进 `companion_private.schema_migrations`（文件末尾的 `insert into companion_private.schema_migrations(name) values ('<文件名>');`），`migrate.sh` 只看这张表，按文件名顺序补执行没记录的：新增迁移不用登记到任何清单，合并进 main 就会在下次部署时执行。每个迁移文件自己是一个事务，中途出错整个文件不生效。没有那一行 `insert` 的迁移会被拒绝执行。更早的迁移没有记录，线上都已经执行过。

先执行迁移，再部署新代码：迁移执行完到新服务器接手之间（一两分钟），旧代码跑在新结构上。所以迁移不能删掉或改掉旧代码还在用的函数、列；要删，分两次部署：先发不再用它的代码，下一次再发删除的迁移。

**加内测账号**：Supabase 后台 Authentication → Users → Add user → Create new user，填邮箱和密码，勾自动确认，密码私下给对方。App 用邮箱 + 密码登录，不发邮件，所以现在不需要域名和发信服务。

**加模型密钥**：在管理后台"模型与额度"页设置和更换（见 `ADMIN_CONSOLE.md` 的"模型厂商的 Key"）。Fly 环境变量里的同名 Key 是兜底。没有密钥时聊天回复显示"即将开放"。

**加语音密钥**：`fly secrets set -a companion-social-api MINIMAX_API_KEY=...`（MiniMax 国际版 platform.minimax.io 的 key）。没有它时 `GET /v0/voices` 返回 `available: false`，家机只打字。主人发语音要用 MiniMax 的语音转文字，它不在 Starter 包月里，要在 MiniMax 充按量付费的余额。语音的每日条数和保存天数在 `companion_private.chat_quota`（`daily_voice`、`daily_owner_voice`、`voice_keep_days`）。

**音色克隆（开关 `VOICE_CLONE`，默认关）**：底座已经在了（迁移 0133、`POST /v0/voices`），但克隆那一段是照 MiniMax 的文档写的，**还没对着真的服务跑过**。打开开关之前按顺序做：

1. 先试一次（会花钱：每个克隆出来的音色在第一次开口时收一次费，写这段时是 1.5 美元，另加念的字数）。准备一段 10 秒到 5 分钟、一个人说话、没有音乐的录音，在仓库根目录运行 `MINIMAX_API_KEY=... npm run voice:try -- ~/Desktop/me.m4a`。它会克隆、用这个音色念十句带情绪的话、把 mp3 存在录音旁边的 `me.m4a.clone/` 里，念完把音色从服务商那边删掉。想留着继续比较就加 `--keep`，以后用 `--forget <编号>` 删。
2. 看它打印的内容：克隆有没有成功。文档里有一个"没有克隆权限，请检查账号认证"的错误（2038），包月套餐能不能克隆要以这一步为准。
3. 听一下像不像、情绪对不对。现在只接了 MiniMax；盲听榜上有比它更像的（字节 Seed TTS、阿里 Qwen-Audio、Fish Audio），换服务商要再写一个适配。
4. 想清楚谁付这 1.5 美元：现在**没有记到主人头上，也没有进账本**。每人最多几个在 `companion_private.chat_quota.own_voices`（默认 2）；服务商账号能放的音色个数也有上限（MiniMax Starter 是 10 个）。
5. 都没问题再到管理台打开 `VOICE_CLONE`。

没删干净的音色：主人删除音色或注销账号时，服务商那边删除失败的，会留在 `companion_private.owner_voices` 里，`status` 是 `REMOVED`。隔一阵看一眼 `select id, provider_voice, removed_at from companion_private.owner_voices where status = 'REMOVED'`，用 `npm run voice:try -- --forget <provider_voice>` 在服务商那边删掉，再把这一行删了。

**系统推送**：API 服务器每 5 秒看一次有没有要发的通知，经 Expo 的推送服务（`exp.host`）发出去，不需要密钥。管理后台的"系统推送"开关关着时什么都不发。两个可选的环境变量：`PUSH_SCHEDULER_SECONDS`（几秒看一次，`0` 是不发）；`EXPO_ACCESS_TOKEN`（只有在 Expo 项目里打开了"enhanced push security"才需要，用 `fly secrets set` 设）。日志里只有 `Push request failed`、`Push refused by Expo` 这类一行字，没有手机令牌和通知内容。

## 备份和恢复

Supabase 免费版**没有自动备份**（付费的 Pro 版每天备份、留 7 天）。现在唯一的数据备份是 `backup.sh` 做的：

- 每次部署、执行迁移之前自动做一次，放在 `~/GE/011120-backups/data-<时间>-before-<版本>.dump`。也可以随时单独做：`ADMIN_DB=… bash backend/scripts/backup.sh ~/GE/011120-backups`。
- 备份里有：我们自己的三个 schema（`public`、`companion_private`、`companion_admin`）的结构和数据，加上 Supabase 的 `auth`（登录账号）和 `storage`（图片的登记）。**图片文件本身不在里面**，它们在 Supabase 存储里。
- 备份文件里是用户的聊天、记忆和账号：目录和文件只有本机用户能读，不上传、不进仓库。超过 30 天的旧备份在新备份成功后自动删除。
- 维护者的电脑每天 20:00（它自己的时钟）再做一次，文件名带 `daily`。电脑睡着时醒来补跑，关机的那天没有。连不上时每分钟再试一次、一共 5 次，还不行就弹一条通知；每次的结果记在 `~/GE/011120-backups/daily.log`。
- 备份只在这一台电脑上，电脑坏了备份也没了。要另一处也有，升级 Pro 版。

每天那一次是 macOS 的定时任务 `local.011120.backup`，它运行 `~/GE/011120-backup.sh`。停用：`launchctl bootout gui/$(id -u)/local.011120.backup`。这个脚本和部署脚本一样不在仓库里，内容就是：

```sh
#!/usr/bin/env bash
set -uo pipefail
D=~/GE/011120-deploy
DIR=~/GE/011120-backups
export PATH="/Applications/Postgres.app/Contents/Versions/17/bin:$PATH"   # pg_dump
echo "== $(date '+%Y-%m-%d %H:%M:%S')"
for try in 1 2 3 4 5; do
  ADMIN_DB="$(grep -m1 '^postgres' ~/.011120-password)" bash "$D/backend/scripts/backup.sh" "$DIR" daily && exit 0
  [ "$try" = 5 ] || sleep 60
done
osascript -e 'display notification "今天的线上数据没有备份成功，原因见 ~/GE/011120-backups/daily.log" with title "011120 备份失败"' || true
exit 1
```

任务文件是 `~/Library/LaunchAgents/local.011120.backup.plist`（里面的路径要写全，不能用 `~`）。放好后 `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.011120.backup.plist` 装上，`launchctl kickstart gui/$(id -u)/local.011120.backup` 立刻跑一次：

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>local.011120.backup</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>/Users/用户名/GE/011120-backup.sh</string></array>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>20</integer><key>Minute</key><integer>0</integer></dict>
  <key>StandardOutPath</key><string>/Users/用户名/GE/011120-backups/daily.log</string>
  <key>StandardErrorPath</key><string>/Users/用户名/GE/011120-backups/daily.log</string>
</dict>
</plist>
```

恢复是手工活，在本地数据库上演练过（恢复出来的函数、索引、约束和原库一致），**没有在真的 Supabase 上演练过**：

1. 先看备份里有什么：`pg_restore --list <文件>`。只想找回某张表、某个人的数据时，恢复到本地一个空库里再查：`create extension btree_gist;`，`create schema extensions; create extension pgcrypto schema extensions;`，然后 `pg_restore --no-owner -d <本地库> <文件>`。
2. 整个库没了、要搬到新的 Supabase 项目：新项目按"从零搭一套"建好结构后，用 `pg_restore --data-only` 把数据灌回去（`auth` 和 `storage` 的表新项目里已经有，只灌数据）；`CONNECTION_SECRET_KEY` 等密钥要用原来的，否则主人存的模型 Key 解不开。

## 连接和密码

- `$ADMIN_DB`：Supabase 管理员（`postgres`）的 Session pooler 连接串，存在维护者电脑的 `~/.011120-password`（权限 600），不进仓库、不贴聊天。用 Session pooler 是因为直连地址只有 IPv6。
- API 服务器用专用登录 `companion_api_login`：`noinherit`，只是 `companion_api` 的成员，自己什么都读不到，服务器每个事务里 `set local role companion_api`（见迁移 0036）。密码随机生成，只存在 Fly 的 secrets 里，没人知道；要换就重新生成一个，用 `alter role companion_api_login password '<SCRAM 校验值>'` 改，再 `fly secrets set DATABASE_URL=...`。传 SCRAM 校验值而不是明文，Supabase 日志里就不会有密码。
- Fly secrets：`DATABASE_URL`（用户名写成 `companion_api_login.<项目 ref>`，走 Session pooler）、`SUPABASE_URL`、`SUPABASE_PUBLISHABLE_KEY`。

## 换一台电脑

部署和备份靠维护者电脑上几样不在仓库里的东西。换电脑时照下面做，**新电脑能备份、看得到 Fly 之后再清旧电脑**：

1. **密钥文件**：`~/.011120-*`（权限 600）原样拷到新电脑的同一位置，不经过聊天软件和网盘。最要紧的是 `~/.011120-connection-key`（`CONNECTION_SECRET_KEY`）：丢了它，主人存的模型 Key 和工具令牌都解不开；别的都能重新生成。
2. **工具**：Node 24；PostgreSQL 17 的 `psql`、`pg_dump`、`pg_restore`（现在用的是 Postgres.app，装在别处时改两个脚本里的 `PATH`）；`fly`（`fly auth login`）；`gh`（`gh auth login`）；Tailscale（管理后台只在 Tailscale 里打得开）。
3. **仓库**：旧电脑上没推送的分支先推上去。新电脑 `git clone` 到 `~/GE/011120`，再 `git -C ~/GE/011120 worktree add --detach ~/GE/011120-deploy origin/main`（部署专用的那一份）。
4. **两个脚本**：`~/GE/011120-deploy.sh` 和 `~/GE/011120-backup.sh`，内容在上面。
5. **每天的备份**：把 `~/GE/011120-backups/` 拷过去（里面是用户数据，同样不经过聊天软件和网盘），装上定时任务并立刻跑一次（见"备份和恢复"），看 `daily.log` 里有没有"备份完成"。新电脑不是 Mac 时定时用 cron（`0 20 * * * bash ~/GE/011120-backup.sh >> ~/GE/011120-backups/daily.log 2>&1`），脚本最后弹通知的那一行换成那台机器能用的办法。
6. **确认**：第 5 步备份成功，说明数据库密码和 `pg_dump` 都对；`fly status -a companion-social-api` 看得到机器，说明能部署。
7. **清旧电脑**：`launchctl bootout gui/$(id -u)/local.011120.backup`，删掉 `~/Library/LaunchAgents/local.011120.backup.plist`、`~/.011120-*`、`~/GE/011120-backups/`；`fly auth logout`、`gh auth logout`；在 Tailscale 后台移除这台设备。

## 从零搭一套（记录这次的步骤）

1. Supabase 新建项目，地区东京；建项目时 Data access 三项都不勾（Data API 不用：App 只用 Supabase 登录，数据都走我们的 API）。Authentication 里关掉公开注册和匿名登录。
2. 按文件名顺序执行 `backend/supabase/migrations/*.sql`，任何一个出错就停。不要执行 `backend/db-tests/` 里的文件。
3. 建 `companion_api_login`（见上），`grant companion_api to companion_api_login`。
4. `fly apps create companion-social-api`，`fly secrets import`（从标准输入读，密码不出现在命令里），`fly deploy --ha=false`。
5. 检查：`/healthz` 返回 `{"ok":true,"mode":"supabase-auth","version":"…","database":"UP"}`；不带登录调用接口返回 401。

## 说明

- 机器设为永不休眠：聊天回复在请求返回之后才在后台生成，休眠会把它掐断。
- 现在只开一台。代码可以多台同时跑：谁来写一条回复、一篇日记、发一条推送，都由数据库里的"认领"决定，两台不会写两遍（每次部署新旧两台就并排跑一小会儿）。要抗住一台机器出故障，`fly scale count 2 -a companion-social-api` 再开一台（每月多几美元）。每台服务器最多用 7 条数据库连接，因为 Supabase 的 Session pooler 默认给一个登录最多 15 条，两台正好放得下；要开第三台，先在 Supabase 后台把 Pool Size 调大。只存在单台机器内存里的东西有：每个主人 10 分钟 10 次的"测试连接"限制、本地 Agent 同一时间一个长轮询的限制、天气和音色试听的缓存；两台时这些各算各的，不影响正确性。
- Supabase 把 pgcrypto 装在 `extensions` schema，迁移里不要写 `public.digest`，用内置的 `sha256(convert_to(x,'UTF8'))`。本地测试环境（`backend/db-tests/bootstrap.sql`）也照这样装，写错会在测试里报错。
- 重新部署时正在生成的回复：服务器收到停止信号后不再接新请求，把正在写的回复写完再退出，最多等 60 秒（`fly.toml` 的 `kill_timeout`）。没有回复在写时马上退出，部署时间不变。60 秒还没写完的那条不会丢：两分钟后 App 再取这个会话时，由新服务器重新生成。
