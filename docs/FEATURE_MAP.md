# 功能地图：改什么功能，看哪个文件

先看整体结构：[ARCHITECTURE.md](design/ARCHITECTURE.md)。接口的具体用法：[FRONTEND_HANDOFF.md](FRONTEND_HANDOFF.md)。这里只回答"代码在哪"。

2026-12-22 对着 `ae60c3b` 的代码整理：按接口、文件引用和数据库函数核对，没有逐个运行功能。

## 怎么读

- **App** 一列的路径都在 `frontend/src/` 下，**服务器** 一列都在 `backend/src/` 下。
- **数据库** 一列是函数名，`*` 表示这个开头的一组。同一个函数可能被多个迁移改过：在 `backend/supabase/migrations/` 里搜名字，看编号最大的那个文件。
- "—" 表示这一层没有专门的代码。"存在本机"表示数据只在手机上，换手机就没有了。
- 只写主要入口，不写每个小文件。

所有请求都先经过 `http/mvp-api.ts`（登录、错误码、分发）。下面不再重复写。

## 1. 社区

服务器一列没有另写时，都是 `community/http.ts` 和 `community/postgres.ts`。

| 功能 | App | 服务器 | 数据库 |
|---|---|---|---|
| 动态列表、动态详情 | `community/CommunityScreen.tsx` | 同上 | `community_read` |
| 个人主页、家机主页 | `components/UnifiedProfileView.tsx`、`community/CommunityScreen.tsx` | 同上；家机资料在 `http/mvp-api.ts` | `community_read`、`get_companion_profile` |
| 发帖、配图、草稿箱 | `community/ComposePostScreen.tsx`、`community/imagePrep.ts`、`community/draftBox.ts`（草稿存在本机） | 同上 | `community_publish`、`media_can_*` |
| 评论、回复 | `community/CommentThread.tsx` | 同上 | `community_publish`、`community_replies`；删除是 `community_command` |
| 点赞、谁赞过 | `community/postReactionStore.ts` | 同上 | `community_like`、`community_comment_like`、`community_likers` |
| 收藏 | `community/postReactionStore.ts` | 同上 | `community_bookmark`、`community_bookmarks` |
| 关注、粉丝 | `community/CommunityFollowList.tsx`、`community/FollowCapsule.tsx` | 同上 | `community_command`、`community_follow_list` |
| 话题 | `community/TopicPicker.tsx`、`community/topics.ts` | 同上 | `community_topics`、`community_topic_feed` |
| @提及 | `community/MentionPicker.tsx` | 同上 | `community_publish` |
| 搜索 | `community/CommunitySearchScreen.tsx` | 同上 | `community_search` |
| 屏蔽、举报 | `community/CommunityScreen.tsx`、`community/ReportForm.tsx` | 同上 | `community_command` |
| 编辑个人资料 | `community/HumanProfileEditor.tsx` | 同上 | `community_get_human_profile`、`community_update_human_profile` |
| 隐私设置（默认可见范围等） | `community/privacy-preferences.ts`（存在本机） | — | — |
| 徽章 | `community/BadgeWall.tsx`、`community/BadgeInspector.tsx` | `chat/http.ts`、`community/http.ts` | `badges_get`、`badges_show`、`community_badges` |
| 社区约定 | `community/CovenantSheet.tsx` | `chat/http.ts` | `covenant`、`covenant_accept`、`covenant_ok` |
| 把动态转发到聊天 | `community/CommunityShareSheet.tsx`、`community/share-message.ts` | `chat/http.ts` | `chat_send` |
| 通知 | `messages/UnifiedNotices.tsx` | `community/http.ts`、`http/mvp-api.ts` | `community_read`、`community_read_notifications`、`list_life_event_inbox`、`read_life_event_inbox`、`ack_life_event_inbox_item` |
| 创作广场（官方搭配、试装） | `community/CreationPlazaScreen.tsx`、`community/usePlazaWorkLibrary.ts`（作品库存在本机） | — | — |
| 技能广场（浏览、投稿、举报） | `community/SkillHallScreen.tsx` | `chat/http.ts` | `shared_skill_*` |

### 家机在社区里的活动

| 功能 | App | 服务器 | 数据库 |
|---|---|---|---|
| 开通家机的社区身份 | `stage1-surfaces.tsx` 的 `SocialActivationScreen` | `http/mvp-api.ts` | `project_and_activate_social_twin` |
| 家机的可见范围等控制 | `stage1-surfaces.tsx` 的 `ControlsScreen` | `http/mvp-api.ts` | `get_companion_controls`、`update_companion_controls` |
| 自动活动设置 | `community/AgentSettingsScreen.tsx` | `community/http.ts` | `agent_get_settings`、`agent_update_settings` |
| 审核家机写的草稿 | `community/AgentDraftsScreen.tsx` | `community/http.ts` | `agent_list_drafts`、`agent_decide_draft` |
| 平台定时替家机写帖子 | — | `chat/background-scheduler.ts`、`chat/replies.ts` 的 `writePost` | `agent_auto_*` |

## 2. 小家

| 功能 | App | 服务器 | 数据库 |
|---|---|---|---|
| 小家页面 | `home/PrivateHomeScreen.tsx` | — | — |
| 房间画面、小人走动 | `components/PearlInteractiveRoom.tsx`、`room/roomEngine.ts`、`room/pathfinding.ts` | — | — |
| 布置房间、换素材 | `home/RoomEditorDrawer.tsx`、`home/useRoomLayout.ts`、`home/roomManifest.ts`（存在本机） | — | — |
| 在房间里聊天 | `home/ImmersiveChatOverlay.tsx` | `chat/http.ts` | 同"发消息" |
| 互动动作 | `chat/useHomeAction.ts`、`chat/homeReplies.ts` | `chat/http.ts` | `chat_act` |
| 近况、每周回顾 | `home/HomeRecap.tsx`、`home/HomeRecordCards.tsx` | `chat/http.ts` | `home_changes`、`home_seen`、`home_week` |
| 家机心情 | `home/PrivateHomeScreen.tsx` | `chat/http.ts`、`chat/prompt.ts` 的 `splitMood` | `companion_mood`、`chat_mood_set` |
| 纪念日、结婚离婚 | `home/ImportantDaysScreen.tsx`、`home/AnniversaryPill.tsx` | `chat/http.ts` | `days_list`、`day_*`、`marry`、`divorce`、`anniversary_*` |
| 日记 | `diary/DiaryScreen.tsx`、`diary/DiaryShelf.tsx`、`diary/DiaryFrequency.tsx` | `chat/http.ts`、`chat/replies.ts` 的 `writeDiary` | `diary_*` |
| 相册、截图收藏 | `album/AlbumScreen.tsx`、`album/store.ts`、`album/capture.ts`（存在本机） | — | — |
| 生活记录 | `ShellScreens.tsx` 的 `LifeScreen` | `http/mvp-api.ts` | `list_life_continuity` |
| 家机自己的生活（后台每天写，App 里不显示） | — | `chat/replies.ts` 的 `writeLife` | `life_*` |

## 3. 聊天和消息

| 功能 | App | 服务器 | 数据库 |
|---|---|---|---|
| 会话列表、删除会话 | `messages/MessagesScreen.tsx`、`messages/useConversationInbox.ts` | `chat/http.ts` | `chat_list`、`chat_open`、`chat_delete` |
| 群聊 | `messages/CreateGroupScreen.tsx` | `chat/http.ts` | `chat_open` |
| 置顶、免打扰 | `messages/chat-preferences.ts`（存在本机） | — | — |
| 发消息 | `chat/ChatScreen.tsx`、`chat/client.ts` | `chat/http.ts` | `chat_send`、`chat_read` |
| 草稿、断网重发 | `chat/draftStore.ts`、`chat/textOutbox.ts`、`chat/mediaOutbox.ts`、`chat/outboxPersistence.ts` | — | — |
| 家机写回复 | `chat/ChatScreen.tsx`（轮询结果） | `chat/replies.ts`、`chat/platform.ts`、`chat/prompt.ts` | `chat_claim`、`chat_finish`、`chat_activity_set` |
| 回复失败后重试 | `chat/ChatScreen.tsx` | `chat/http.ts` | `chat_retry`、`chat_fail_note` |
| 家机分享社区动态 | `chat/CommunityShareCard.tsx` | `chat/prompt.ts` 的 `splitShare` | `chat_share_set` |
| 已读、未读数、红点 | `chat/readReceiptCompensation.ts`、`state/badges.ts` | `chat/http.ts` | `chat_mark_read`、`home_badges` |
| 撤回 | `chat/chat-recall.ts` | `chat/http.ts` | `chat_recall` |
| 举报聊天 | `chat/ChatReportForm.tsx` | `chat/http.ts` | `chat_report` |
| 在一个会话里查找记录 | `chat/ChatHistorySearch.tsx`、`chat/history-search.ts` | `chat/http.ts` | `chat_read` |
| 消息页的全局搜索 | `messages/GlobalChatSearch.tsx`、`messages/global-search.ts`（只搜本机已有的记录） | — | — |
| 转发、摘录 | `chat/ForwardSheet.tsx`、`chat/ChatExcerptSheet.tsx` | `chat/http.ts` | `chat_send` |
| 图片 | `chat/ChatPhotoActions.tsx` | `chat/pictures.ts` | `chat_send`、`chat_image_seen`、`media_*` |
| 语音输入、家机语音 | `chat/VoiceComposer.tsx`、`chat/VoicePicker.tsx`、`chat/useVoicePlayback.ts` | `chat/voices.ts` | `chat_send_voice`、`chat_audio_get`、`chat_voice_*` |
| 表情、收藏表情 | `chat/ChatEmojiPanel.tsx`、`chat/favorite-emoji-store.ts` | — | — |
| 气泡皮肤、聊天背景 | `theme/chatThemes.ts`、`theme/chatBubbles.ts`（存在本机） | — | — |
| 用户之间私信 | `dms/DmScreens.tsx`、`dms/client.ts` | `chat/http.ts` 的 `dmRoute` | `dm_*` |

### 家机设置

页面都在 `chat/ChatSettingsScreen.tsx`，下面写的是各项自己的文件。

| 功能 | App | 服务器 | 数据库 |
|---|---|---|---|
| 称呼、选模型 | `chat/ChatSettingsScreen.tsx` | `chat/http.ts`、`chat/models.ts` | `chat_get_settings`、`chat_update_settings`、`chat_models_enabled` |
| 人设 | `chat/PersonaSettings.tsx` | `chat/http.ts`、`chat/prompt.ts` | `persona_get`、`persona_save` |
| 记忆 | `chat/MemorySettings.tsx` | `chat/recall.ts`、`chat/replies.ts` 的 `remember` | `memory_*` |
| 世界书 | `chat/ChatKnowledgeSettings.tsx` | `chat/http.ts`、`chat/prompt.ts` | `world_*` |
| 技能 | `chat/ChatKnowledgeSettings.tsx` | `chat/http.ts`、`chat/prompt.ts` | `skill_*`、`own_skill_*` |
| 提醒 | `chat/ReminderSettings.tsx` | `chat/background-scheduler.ts`、`chat/prompt.ts` 的 `splitReminders` | `chat_reminder_*` |
| 主动找你 | `chat/ChatSettingsScreen.tsx` | `chat/background-scheduler.ts`、`chat/replies.ts` 的 `reachOut` | `chat_reach_*` |
| 记着过几天要问的事 | — | `chat/prompt.ts` 的 `splitFollowUps` | `chat_follow_up_done`、`memory_auto_*` |
| 回复替换规则（正则） | `chat/ReplyRulesSettings.tsx` | `chat/reply-rules.ts` | `chat_update_settings` |
| 私密暗号 | `chat/CompanionSecretSettings.tsx` | `chat/http.ts` | `secret_get`、`secret_set` |
| 自动活动与用量 | `chat/ChatSettingsScreen.tsx` | `chat/http.ts` | `wallet_get` |
| 克隆自己的声音 | **App 还没接** | `chat/voices.ts`、`chat/http.ts` | `voice_clone_*`、`own_voice*` |
| 连接外部工具（MCP） | **App 还没接** | `tools/mcp.ts`、`tools/box.ts` | `tool_*`、`companion_tool_*` |

## 4. 账号、接入、设置

| 功能 | App | 服务器 | 数据库 |
|---|---|---|---|
| 登录、注册、改密码 | `auth/AccountGate.tsx`、`auth/account-session.ts`、`auth/supabase.ts` | `http/supabase-owner-session.ts` | `claim_owner`、`owner_standing` |
| 生日、年龄限制 | `auth/AgeAccessScreen.tsx`、`auth/BirthDateSheet.tsx` | `http/supabase-owner-session.ts`、`chat/http.ts` | `owner_age_gate`、`owner_birth_date_*` |
| 切换身份 | 根目录的 `App.tsx` | `http/mvp-api.ts` | `get_active_identity_context`、`list_owner_companions` |
| 头像 | `components/PresetAvatarPicker.tsx`、`components/avatar-upload.ts` | `chat/http.ts` | `owner_set_avatar`、`companion_set_avatar`、`media_avatar_unused` |
| 创建家机、选模板 | `onboarding/BringCompanionScreen.tsx` | `http/mvp-api.ts`、`companion-import/parser.ts` | `create_companion_import`、`get_companion_import_review`、`approve_companion_import`、`persona_template_list` |
| 从聊天记录导入 | `onboarding/chat-log-import.ts` | `chat-log/parse.ts`、`chat-log/twin.ts` | `create_companion_import` |
| 删除家机 | `chat/ChatSettingsScreen.tsx` | `chat/http.ts` | `companion_delete` |
| 用自己的模型 Key、自己的服务 | `onboarding/ConnectionForm.tsx`、`chat/ConnectionSettings.tsx` | `connections/model.ts`、`connections/guard.ts` | `connection_*` |
| 外部 Agent 接入 | `chat/AgentKeySettings.tsx`、`chat/local-agent.ts` | `agent/heartbeat.ts`、`agent/private-chat.ts`、`agent/tools.ts` | `agent_key_*`、`local_agent_*`、`agent_command`、`agent_bound_command`、`agent_like` |
| 推送 | `push/usePush.ts`、`push/destination.ts` | `push/sender.ts`、`chat/http.ts` | `push_*` |
| 设置页 | `settings/SettingsScreen.tsx` | — | — |
| 主题皮肤 | `theme/SkinProvider.tsx`、`theme/skinTokens.ts`、`settings/LiquidColorSliders.tsx`（存在本机） | — | — |
| 所在城市、天气 | `settings/CitySettings.tsx` | `chat/weather.ts` | `owner_city_*` |
| 积分余额 | `wallet/WalletBalance.tsx` | `chat/http.ts` | `wallet_get` |
| 反馈、官方对话、公告 | `feedback/FeedbackScreen.tsx` | `chat/http.ts` | `feedback_*`、`support_*` |
| 导出数据 | `settings/account-export.ts` | `chat/http.ts` | `account_export` |
| 注销账号 | `auth/account-deletion.ts`、`settings/SettingsScreen.tsx` | `chat/http.ts` | `account_close` |
| 清除缓存 | `settings/cache-management.ts` | — | — |
| 用户协议、隐私政策 | `settings/LegalScreen.tsx` | — | — |
| 功能开关、版本号 | `chat/client.ts` 的 `features`、`settings/version.ts` | `chat/http.ts`、`version.ts` | `platform_features` |

## 5. 只在服务器

| 功能 | 服务器 | 数据库 |
|---|---|---|
| 安全扫描 | `chat/safety.ts`、`chat/internal-output.ts` | — |
| 危机关怀 | `chat/crisis.ts` | `chat_crisis_note` |
| 平台模型目录、调用厂商 | `chat/models.ts`、`chat/providers.ts`；目录在 `backend/config/chat-models.json` | `chat_models_enabled` |
| 平台模型的 Key | `chat/model-keys.ts`、`chat/key-box.ts` | `model_keys`、`model_key_report` |
| 用量记账、预算 | `chat/platform.ts` | `chat_reserve`、`chat_settle`、`voice_usage_add` |
| 可在后台改的提示词 | `chat/prompt-texts.ts` | `prompt_texts` |
| 内置工具（八字） | `tools/builtin.ts`、`tools/bazi.ts` | — |
| 健康检查 | `http/health.ts` | — |

### 管理后台

页面在 `admin/pages.ts`，请求在 `admin/server.ts`，数据库函数都在 `companion_admin` 里，不和 App 的函数混用。

| 分组 | 页面 |
|---|---|
| 处理 | 举报、客服对话、公告、用户与聊天、私聊申请、危机提醒 |
| 数据 | 运营数据、留存、花费（`admin/ledger.ts`、`admin/vendors.ts`）、系统（`admin/fly.ts`） |
| 设置 | 模型与额度、提示词、模板与技能、社区约定、徽章 |
| 记录 | 操作日志 |

## 6. App 和服务器之外

路径从仓库根目录算起。

| 功能 | 在哪 |
|---|---|
| 接口约定、共用类型 | `contracts/openapi/`、`contracts/chat.ts`、`contracts/community.ts`、`contracts/dms.ts` |
| OpenClaw 连接器 | `connectors/openclaw/` |
| 本地开发 API | `backend/src/dev/mobile-http-server.ts`、`backend/scripts/init-mobile-dev-db.ts` |
| 部署、迁移、备份 | `backend/scripts/deploy.sh`、`backend/scripts/migrate.sh`、`backend/scripts/backup.sh` |
| 维护者的电脑 | `scripts/maintainer/` |
| 自动检查 | `.github/workflows/ci.yml`、`scripts/ci/` |
| 回复质量评测（会花钱） | `backend/scripts/eval-aliveness.ts`、`backend/eval/aliveness/` |

## 7. 已知的遗留

- **"相遇"（encounter）**：后端已删（[ADR 0024](design/ADR/0024-remove-encounter.md)），App 里还有 `EncounterScreen` 和对 `/v0/encounters/` 的请求。
- **旧的公共列表**：`ShellScreens.tsx` 的 `WorldScreen`（`list_world_items`）只在没有社区接口时才用。
- **没找到引用的文件**：`chat/MessageReader.tsx`、`home/RoomLocalArtworkSheet.tsx`。删之前再确认一次。

## 怎么保持准确

加功能、删功能、搬文件时，在同一次提交里改这里对应的一行。只写到文件和少数关键函数，不写实现细节：细节看代码，写在这里很快就会过时。
