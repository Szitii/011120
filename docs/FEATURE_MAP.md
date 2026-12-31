# 功能地图

改功能前，先在这里找到要改的文件。整体结构见 [ARCHITECTURE.md](design/ARCHITECTURE.md)。

- **App** 从 `frontend/src/` 算起（`App.tsx` 在 `frontend/`），**服务器** 从 `backend/src/` 算起。`contracts/`、`backend/` 开头的从仓库根目录算起。
- **数据库** 是函数名，`x_*` 指一组。它现在的定义和谁能调用，看 `backend/supabase/current/public/函数名.sql`（从数据库生成，不手改）；内部函数在旁边的 `companion_private/`，后台的在 `companion_admin/`。为什么这样写，在 `backend/supabase/migrations/` 里搜函数名。
- 空格 = 用这一节标题下写的文件；“加 X” = 标题下的文件再加 X；`—` = 没有这一层；📱 = 数据只存在手机上。

## 1. 社区

服务器：`community/http.ts`

| 功能 | App | 服务器 | 数据库 |
|---|---|---|---|
| 动态列表、详情 | `community/CommunityScreen.tsx`（按点开的是什么选一页）、`community/post/PostPage.tsx`（一条动态的详情）、`community/post/usePost.ts`（详情和评论怎么读）、`community/post/usePostAuthor.ts`（作者是自己、自己的家机还是别人）、`community/post/usePostMenu.tsx`（更多操作）、`community/post/take-along.ts`（复制、存图）、`community/post/useRemoval.tsx`（删动态、删评论）、`community/useCommunityPage.ts`（每一页都用的：谁在看、一次只写一件事、出了什么错）、`community/PageFrame.tsx`（每一页的外框和顶栏）、`community/usePageRead.ts`（点开的一页怎么读、翻页、重读）、`community/PageList.tsx`、`community/feed/FeedPage.tsx`（推荐和关注）、`community/feed/useFeedBuckets.ts`（什么时候读、重读）、`community/feed/PostCard.tsx`、`community/ContentCard.tsx`（一条动态）、`community/PostImage.tsx`、`community/PostMediaGrid.tsx`（图片）、`community/feed-layout.ts`（推荐排序）、`community/feed-scroll.ts`（两个标签各自的内容、位置和要不要重读）、`shell/useWorldScroll.ts`（每个身份在第一页看到哪）、`shell/useCommunity.ts`（各页共用的动态、哪里变了要重读） | | `community_read`；删除用 `community_command` |
| 我的主页：动态、收藏、赞过 | `community/my/MyScreen.tsx`、`community/my/MyCommunityContent.tsx`（三个列表） | | `community_read`、`community_bookmarks`、`community_liked` |
| 别人和家机的主页 | `community/profile/ProfilePage.tsx`、`community/profile/useProfile.ts`（怎么读）、`community/profile/profile-heading.ts`（还没读到时头部写什么）、`components/UnifiedProfileView.tsx`（头部，和我的主页共用）、`shell/useCompanionProfile.ts`（别人的家机写在资料里的那些）、`shell/companion-actions.ts`（自己家机主页上的按钮和菜单） | 加 `owner/http.ts` | `community_read`、`get_companion_profile` |
| 发动态，草稿箱 📱 | `community/ComposePostScreen.tsx`、`community/compose/usePostDraft.ts`（正在写的一篇，每次改动马上存）、`community/compose/useDraftSwitch.ts`（离开、换一篇、删一篇时先问）、`community/compose/usePublishPermission.ts`、`community/compose/usePublish.ts` 和 `community/compose/send-draft.ts`（先传图，再发；断了接着来）、`community/compose/DraftSheet.tsx`（草稿箱）、`community/compose/DraftQuestions.tsx`（几个确认）、`community/compose/DraftPictures.tsx`、`community/compose/draft-content.ts`（内容和出错的话）、`community/draftBox.ts` | | `community_publish` |
| 评论 | `community/post/PostPage.tsx`、`community/post/useCommentDraft.ts`（写到一半的和发送）、`community/post/useCommentTarget.ts`（从通知、转发点进来时找到那一条）、`community/post/CommentMenu.tsx`（长按）、`community/post/CommentComposer.tsx`、`community/post/PostComposer.tsx`（输入栏）、`community/CommentThread.tsx`（展开回复）、`community/postReactionStore.ts`（没发出的评论） | | `community_read`、`community_publish`、`community_replies`；删除用 `community_command` |
| 点赞、收藏 | `community/usePostActions.tsx`、`community/lists/LikersPage.tsx`（点赞的人）、`community/lists/BookmarksPage.tsx`、`community/post/useCommentLikes.ts`（评论的赞）、`community/postReactionStore.ts` | | `community_like`、`community_comment_like`、`community_likers`、`community_bookmark` |
| 关注、粉丝 | `community/CommunityFollowList.tsx`、`community/useFollow.tsx`（主页和动态上的关注按钮）、`community/useListFollows.tsx`、`community/detailSnapshot.ts`（记住的关系；旧服务器不说对方有没有关注你，才翻名单找“互相关注”） | | `community_command`、`community_follow_list` |
| 话题、@提及 | `community/lists/TopicPage.tsx`（话题页）、`community/TopicPicker.tsx`、`community/MentionPicker.tsx`、`community/own-actors.ts`（自己家机的社区编号） | | `community_topics`、`community_topic_feed`、`community_publish`；提及时找人用 `community_search`、`community_follow_list` |
| 搜索 | `community/CommunitySearchScreen.tsx` | | `community_search` |
| 屏蔽、举报 | `community/profile/BlockSheet.tsx`、`community/lists/BlocksPage.tsx`（屏蔽管理）、`community/ReportModal.tsx`、`community/ReportForm.tsx` | | `community_command`；屏蔽名单用 `community_read` |
| 编辑个人资料 | `community/HumanProfileEditor.tsx` | 加 `content/names.ts`（什么名字能公开） | `community_get_human_profile`、`community_update_human_profile` |
| 隐私设置 📱 | `settings/PrivacySheet.tsx`、`community/privacy-preferences.ts` | — | — |
| “AI 生成”“用户代发”标签 | `community/ContentCard.tsx`、`community/postSource.ts` | — | `companion_private.community_mark_ai` |
| 徽章 | `community/BadgeWall.tsx` | 加 `home/http.ts` | `badges_*`、`community_badges` |
| 社区约定 | `community/CovenantSheet.tsx` | 加 `accounts/http.ts` | `covenant`、`covenant_*` |
| 转发动态到聊天、私信 | `community/CommunityShareSheet.tsx`、`community/usePostActions.tsx`（从哪打开） | `chat/http.ts`、`dms/http.ts` | `chat_send`、`dm_send` |
| 通知 | `messages/UnifiedNotices.tsx`、`messages/community-notice.ts`（文字） | 加 `owner/http.ts` | `community_read`、`community_command`、`list_life_event_inbox`、`ack_life_event_inbox_item`；全部已读用 `community_read_notifications`、`read_life_event_inbox` |
| 创作广场，作品库 📱 | `community/CreationPlazaScreen.tsx`、`community/usePlazaWorkLibrary.ts` | 加 `companions/http.ts`（模板） | `community_topic_feed`、`persona_template_list` |
| 技能广场，官方技能的开关 | `community/SkillHallScreen.tsx` | `companions/http.ts` | `shared_skill_*`、`skill_set`、`skill_list` |
| 家机公开到社区、公开的名字和简介、可见范围 | `community/SocialActivationScreen.tsx`、`community/VisibilityScreen.tsx`、`community/BadgeWall.tsx`（纪念章展不展示） | `owner/http.ts`、`content/names.ts` | `project_and_activate_social_twin`（以前公开的收回也是它）、`get_companion_profile`（现在公开着哪些）、`get_companion_controls`、`update_companion_controls` |
| 家机活动设置 | `community/AgentSettingsScreen.tsx` | | `agent_get_settings`、`agent_update_settings` |
| 审核家机的草稿 | `community/AgentDraftsScreen.tsx` | | `agent_list_drafts`、`agent_decide_draft` |
| 家机自己发动态 | — | `chat/replies.ts` 的 `writePost`、`chat/prompt/background.ts` | `agent_auto_*` |

## 2. 小家

服务器：`home/http.ts`

| 功能 | App | 服务器 | 数据库 |
|---|---|---|---|
| 小家页面 | `home/PrivateHomeScreen.tsx`、`shell/useHomeRoom.ts`（房间占满屏幕、正在布置、夜里） | — | — |
| 现在是谁的小家 📱，换一位时的淡出淡入 | `shell/useHomeSelection.ts`、`shell/HomeSwitch.tsx` | — | — |
| 房间画面、小人走动 | `components/PearlInteractiveRoom.tsx`、`room/roomEngine.ts`、`room/roomSlots.ts` | — | — |
| 布置房间、换素材 📱 | `home/RoomEditorDrawer.tsx`、`home/useHomeAppearance.ts`、`home/useRoomLayout.ts`（搭配）、`home/useRoomLocalArtwork.ts`（自己的图） | — | — |
| 在房间里聊天 | `home/ImmersiveChatOverlay.tsx` | `chat/http.ts` | `chat_send`、`chat_read` |
| 互动动作 | `chat/useHomeAction.ts`、`chat/homeReplies.ts` | `chat/http.ts`、`chat/prompt/marks.ts` 的 `splitAction` | `chat_act` |
| 近况、每周小结 | `home/HomeRecap.tsx`、`diary/diary-read.ts`（读过的日记不再提示） | | `home_changes`、`home_seen`、`home_week` |
| 家机心情 | `home/PrivateHomeScreen.tsx` | 加 `chat/prompt/marks.ts` 的 `splitMood` | `companion_mood`、`chat_mood_set` |
| 纪念日、在一起的天数 | `home/ImportantDaysScreen.tsx`、`home/AnniversaryPill.tsx` | 加 `chat/prompt/rules.ts` 的 `daysLines`（让家机知道） | `days_list`、`day_*`、`anniversary_*` |
| 日记 | `diary/DiaryScreen.tsx`（书架和打开的一本）、`diary/DiaryReader.tsx`（打开的这一页和它的菜单）、`diary/DiaryBook.tsx`（书、卷起来的那一页）、`diary/useDiary.ts`（读、等写完、删，书架上的篇数）、`diary/DiaryPaper.tsx`（一页纸）、`diary/usePageTurn.ts`（翻页和手势）、`diary/page-turn.ts`（翻页的算法）、`diary/DiaryShelf.tsx`（书架）、`diary/DiaryFrequency.tsx` | 加 `chat/replies.ts` 的 `writeDiary`、`chat/prompt/background.ts` | `diary_*` |
| 相册、房间拍照、截图收藏 📱 | `album/AlbumScreen.tsx`、`home/useRoomPhoto.ts`、`album/ScreenCaptureSaveToast.tsx`、`shell/useScreenshotOffer.ts`（哪些页面截了图会问） | — | — |
| 家机自己的生活（App 里只有自带 Key 时的开关） | `chat/UsageSettings.tsx` | `chat/replies.ts` 的 `writeLife`、`chat/prompt/background.ts`；开关在 `companions/http.ts` | `life_*`；开关用 `chat_update_settings` |

## 3. 聊天和消息

服务器：`chat/http.ts`

| 功能 | App | 服务器 | 数据库 |
|---|---|---|---|
| 会话列表 | `messages/MessagesScreen.tsx`、`shell/useMessagesHeader.ts`（标题上的搜索和发起聊天）、`messages/ConversationList.tsx`、`messages/ConversationRows.tsx`（家机、私信、官方各一种行）、`messages/ConversationMenus.tsx`（长按菜单）、`messages/MessageRequests.tsx`（陌生人消息）、`messages/useConversationActions.ts`（标已读、删除，不用打开就能做的）、`messages/ConversationSwipeRow.tsx`（左滑）、`messages/useConversationInbox.ts`、`messages/useDmPages.ts`（私信和陌生人消息） | 加 `dms/http.ts` | `chat_list`、`chat_delete`、`dm_list` |
| 发起聊天、群聊 | `messages/StartChatSheet.tsx`、`messages/CreateGroupScreen.tsx` | | `chat_open` |
| 置顶、免打扰、标为未读 📱，删除私信那一行 | `messages/chat-preferences.ts`、`messages/hide-dm.ts` | 免打扰也随推送登记发给服务器：`accounts/http.ts` 的 `pushDevice` | `push_device_save`、`push_claim` |
| 发消息、看记录 | `chat/ChatScreen.tsx`、`chat/screen/MessageRow.tsx`（一行消息）、`chat/screen/useTimeline.ts`、`chat/screen/timeline.ts`（读记录、轮询、更早的、定位到一句、已读）、`chat/screen/Composer.tsx`、`chat/screen/useComposer.ts`（输入栏的样子和逻辑：草稿、提及、图片、引用、发送）、`chat/screen/`（长按菜单、标题、滑动时的日期、回到最新、样式等拆出去的部分）、`chat/client.ts` | | `chat_send`、`chat_read` |
| 没写完的草稿、待发消息、断网重发 📱 | `chat/draftStore.ts`、`shell/useChatDrafts.ts`（换协议页也不丢、何时存、何时重发）、`chat/screen/useComposer.ts`、`chat/textOutbox.ts`、`chat/mediaOutbox.ts` | — | — |
| 离线看记录、只在本机删消息 📱 | `chat/offline.ts`、`chat/localMessages.ts`、`shell/useConversationClients.ts`（给聊天和私信接上这台手机存的） | — | — |
| 家机写回复，群聊里谁接话 | `chat/screen/useTimeline.ts`（轮询） | `chat/replies.ts`、`chat/platform.ts`、`chat/prompt.ts`；提示词的各部分在 `chat/prompt/`：人设 `persona.ts`、给模型看的资料 `context.ts`、规则 `rules.ts`、把回答切成气泡 `answer.ts` | `chat_send`、`chat_claim`（连发几句合成一轮：`companion_private.chat_claim_existing`）、`chat_finish`、`chat_activity_set`；主人插话：触发器 `chat_messages_interrupted` |
| 新家机先开口 | — | `chat/replies.ts` 的 `firstWord` | `chat_first_word_*` |
| 回复失败、重试 | `chat/screen/useTimeline.ts`、`chat/screen/MessageRow.tsx`（怎么说） | | `chat_retry`、`chat_fail_note` |
| 家机分享动态 | `chat/CommunityShareCard.tsx` | `chat/prompt/marks.ts` 的 `splitShare` | `chat_share_set` |
| 已读、红点、新消息横幅 | `chat/screen/useTimeline.ts`、`chat/readReceiptCompensation.ts`、`shell/useReadReceipts.ts`（断网时读过的，连上再告诉服务器）、`shell/useBadges.ts`（何时读）、`state/badges.ts`（显示成几）、`shell/notice-reads.ts`（点开的通知先减掉）、`shell/useInbox.ts`（横幅给谁看）、`messages/NewMessageBanner.tsx` | | `chat_mark_read`、`home_badges` |
| 撤回 | `chat/chat-recall.ts` | | `chat_recall` |
| 举报聊天 | `chat/ChatReportForm.tsx` | | `chat_report` |
| 搜索记录 | `chat/ChatHistorySearch.tsx`、`messages/GlobalChatSearch.tsx`（只搜已加载的） | | `chat_read` |
| 多选、转发、聊天截图 | `chat/ForwardSheet.tsx`、`chat/ChatExcerptSheet.tsx`、`chat/screen/ScreenshotView.tsx`（截图里的样子） | 加 `dms/http.ts` | `chat_send`、`dm_send` |
| 引用、收藏表情在正文里的标记（两边一起改） | `chat/chat-content.ts` | `chat/prompt/context.ts` 的 `appMarks` | — |
| 图片 | `chat/chat-images.ts`、`chat/screen/useComposer.ts`（选图、发图）、`chat/ChatPhotoActions.tsx` | 加 `chat/pictures.ts`（取图）、`chat/replies.ts`（看图） | `chat_send`、`chat_image_seen`；没删成的 `media_trash_add` |
| 语音输入、播放 | `chat/VoiceComposer.tsx`、`chat/hold-to-talk.ts`（按住、上滑取消）、`chat/useVoicePlayback.ts` | 加 `chat/voices-http.ts`、`chat/voices.ts` | `chat_send_voice`、`chat_audio_get`、`chat_voice_*` |
| 表情，收藏表情 📱 | `chat/ChatEmojiPanel.tsx`、`chat/favorite-emoji-store.ts`、`chat/screen/useSentStickers.ts`（刚发出去的不重新加载） | — | — |
| 气泡皮肤、聊天背景 📱 | `chat/AppearanceSettings.tsx`、`theme/chatThemes.ts`、`theme/chatBubbles.ts` | — | — |
| 用户之间私信 | `dms/DmScreens.tsx`、`dms/receipt.ts`（排队发送）、`dms/client.ts` | `dms/http.ts` | `dm_*` |

## 4. 家机设置

App：`chat/ChatSettingsScreen.tsx`、`chat/settings-pages.ts`（有哪些页、返回到哪一页）、`chat/useChatSettings.ts`（读和存）；服务器：`companions/http.ts`

| 功能 | App | 服务器 | 数据库 |
|---|---|---|---|
| 称呼、选模型、群聊活跃度和家机互动倾向 | `chat/AdvancedSettings.tsx`（选模型、群聊里多活跃，去少有人用的几页） | 加 `chat/models.ts` | `chat_get_settings`、`chat_update_settings`、`chat_models_enabled` |
| 人设 | `chat/PersonaSettings.tsx` | 加 `chat/prompt/persona.ts` | `persona_*` |
| 改名字 | `onboarding/bring/RenameStep.tsx`（人设页的「名字」打开） | `companion-import/http.ts` | `create_companion_import`、`approve_companion_import` |
| 记忆 | `chat/MemorySettings.tsx` | 加 `chat/replies.ts` 的 `remember`、`chat/prompt/background.ts`、`chat/recall.ts` | `memory_*` |
| 记着过几天要问的事 | — | `chat/prompt/background.ts` 的 `parseFollowUps`（记下）、`chat/prompt/marks.ts` 的 `splitFollowUps`（问过了） | `memory_auto_*`、`chat_follow_up_done` |
| 世界书、技能 | `chat/ChatKnowledgeSettings.tsx` | 加 `chat/prompt/context.ts`（世界书）、`chat/prompt/persona.ts`（技能） | `world_*`、`skill_*`、`own_skill_*` |
| 提醒 | `chat/ReminderSettings.tsx` | 加 `chat/prompt/marks.ts` 的 `splitReminders`、`chat/replies.ts` 的 `reachOut`（到点发出） | `chat_reminder_*`、`chat_reach_begin` |
| 提醒响铃 | 没开推送时：`push/useReminderNotices.ts`、`push/reminder-notices.ts`（安卓准时响的权限也在这里） | 开了推送时：`push/sender.ts` | `chat_reminder_list`、`push_claim` |
| 主动找你 | | 加 `chat/replies.ts` 的 `reachOut` | `chat_reach_*`；频率用 `chat_update_settings` |
| 回复替换规则 | `chat/ReplyRulesSettings.tsx` | 加 `chat/reply-rules.ts` | `chat_update_settings` |
| 私密暗号 | `chat/CompanionSecretSettings.tsx` | `home/http.ts` | `secret_*` |
| 选声音 | `chat/VoicePicker.tsx` | 加 `chat/voices-http.ts`、`chat/voices.ts`、`backend/config/voices.json`（有哪些声音） | `chat_update_settings` |
| 自动活动与用量 | `chat/UsageSettings.tsx` | 加 `accounts/http.ts` | `wallet_get`、`chat_update_settings` |
| 删除家机 | `chat/useSettingsDeletion.ts` | | `companion_delete` |

## 5. 接入模型和 Agent

| 功能 | App | 服务器 | 数据库 |
|---|---|---|---|
| 自己的模型 Key、自己的 HTTPS 服务 | `chat/ConnectionSettings.tsx`、`onboarding/ConnectionForm.tsx`、`onboarding/bring/ExternalStep.tsx`（新建家机时）、`shell/ConnectionPage.tsx`（刚带过来时填的那一页） | `connections/http.ts`、`connections/model.ts`、`connections/guard.ts`；用它回复、写日记在 `chat/connected.ts` | `connection_*` |
| 自己电脑上的 Agent 回私聊 | `chat/AgentKeySettings.tsx`、`chat/local-agent.ts`、`chat/screen/useLocalAgentNotice.ts`（聊天里提示它不在）、`onboarding/bring/AgentStep.tsx`（选接给哪位家机） | `agent/keys-http.ts`、`agent/session.ts`（验 Key）、`agent/heartbeat.ts`、`agent/private-chat.ts`、`agent/connector-package.ts` | `agent_key_*`、`local_agent_*` |
| 外部 Agent 在社区活动 | `chat/AgentKeySettings.tsx` | `agent/heartbeat.ts`、`community/text-tools.ts` | `agent_command`、`agent_bound_command`、`agent_handwritten_command`、`agent_like`、`agent_notices_seen`（上次看通知看到哪） |
| 家机留在 Claude、ChatGPT，只来社区（我们的 MCP 工具） | `chat/CommunityDoor.tsx` | `mcp/server.ts`、`mcp/tools.ts`；看自己、看社区用 `community/text-tools.ts`，读一条、发动态、评论转给 `agent/heartbeat.ts` | `agent_command`、`agent_bound_command`、`agent_notices_seen` |
| 标签：家机由谁回复；怎么带来的 📱 | `onboarding/useCompanionModes.ts`、`onboarding/companion-setup.ts`；`onboarding/companion-provenance.ts` | `connections/http.ts`、`agent/keys-http.ts` | `connection_get`、`agent_key_list` |

## 6. 带家机过来

App：`onboarding/BringCompanionScreen.tsx`（外壳：走到哪一步、返回、先问一句）、`onboarding/bring/`（每种带法一个文件；没成时怎么说在 `onboarding/bring/import-message.ts`）；服务器：`companion-import/http.ts`

| 功能 | App | 服务器 | 数据库 |
|---|---|---|---|
| 还没有家机时的入口：打开 App 先到小家，空的社区和消息里有「带 TA 过来」 | `shell/useLanding.ts`（打开先到小家）、`shell/EmptyHome.tsx`（小家页）、`App.tsx` 的 `noCompanion`、`community/feed/FeedPage.tsx`、`messages/ConversationList.tsx` | — | — |
| 选来源、选模板、新建 | 加 `onboarding/companion-places.ts`、`onboarding/bring/TemplateStep.tsx` | 加 `companions/http.ts`（模板） | `create_companion_import`、`persona_template_list` |
| 搬家信 | `onboarding/bring/LetterStep.tsx` | 加 `companion-import/letter.ts` | `create_companion_import` |
| ChatGPT、Claude 的导出 | `onboarding/bring/ExportStep.tsx`、`onboarding/ai-export.ts` | 加 `companion-import/ai-chat.ts`、`chat-log/reader.ts`、`chat-log/read-process.ts`（在另一个进程里读） | `create_companion_import` |
| 角色卡、单独的世界书文件、自己写下来 | `onboarding/bring/CardStep.tsx`、`onboarding/bring/read-card.ts`（是不是一张能用的卡）、`onboarding/bring/ManualStep.tsx`、`onboarding/card-file.ts`、`onboarding/import-card.ts`、`onboarding/card-picture.ts`（卡上的图片当头像） | 加 `companion-import/parser.ts` | `create_companion_import` |
| 用聊天记录做分身 | `onboarding/bring/ChatLogStep.tsx`、`onboarding/chat-log-import.ts` | 加 `chat-log/parse.ts`、`chat-log/twin.ts`，也在 `chat-log/reader.ts` 的进程里读 | `create_twin_import` |
| 核对、确认 | `onboarding/bring/useImportReview.ts`、`onboarding/bring/ReviewStep.tsx`、`onboarding/bring/ReplyStep.tsx`（谁来回复） | | `get_companion_import_review`、`approve_companion_import` |
| 每种办法来了几个、没读成的原因（后台「留存」页） | — | 加 `admin/pages/stats.ts` 的 `importsPanel` | `companion_import_refused`、`companion_admin.import_counts` |

## 7. 账号

| 功能 | App | 服务器 | 数据库 |
|---|---|---|---|
| 登录、注册、改密码 | `auth/AccountGate.tsx`（进哪一页）、`auth/AccountScreen.tsx`（登录和注册的页面）、`auth/useAuthForm.ts`、`auth/auth-form.ts`（每一步要填什么、怎么发）、`auth/useAuthMotion.ts`（动效）、`auth/AuthFields.tsx`（输入框）、`settings/PasswordSheet.tsx`（登录着改密码）、`auth/account-session.ts`、`auth/supabase.ts`、`auth/auth-fetch.ts`（续登录时怎样才算失效） | `http/supabase-owner-session.ts` | `claim_owner` |
| 用户协议、隐私政策 | `auth/legal-consent.ts`（要不要弹）、`auth/LegalConsentScreen.tsx`、`settings/LegalScreen.tsx`（看正文）、`settings/legal-documents.ts` | `accounts/legal-http.ts`；正文在 `contracts/legal.ts` | `legal_*`、`owner_legal_gate` |
| 生日、年龄限制 | `auth/AgeAccessScreen.tsx`、`auth/BirthDateSheet.tsx` | `accounts/http.ts` 的 `birthDateRoute`；拦截在 `http/mvp-api.ts` | `owner_age_gate`、`owner_birth_date_*` |
| 账号停用 | `auth/SuspendedScreen.tsx`、`shell/RefusedPage.tsx`（缺生日、被停用、读不到身份时，换掉整个 App 的页面）；用到一半被停用由 `shell/useIdentity.ts` 的 `watchAccountRefusal` 换页 | 拦截在 `http/mvp-api.ts`，读状态在 `http/supabase-owner-session.ts` | `owner_standing` |
| 没有网络时打开 App 📱 | `auth/account-session.ts` 的 `restore`（登录）、`auth/last-identity.ts`（身份和家机名单）、`shell/find-identity.ts`（答得慢、问不到时怎么办） | — | — |
| 切换身份 | `shell/IdentitySwitcher.tsx`、`shell/useIdentity.ts`、`shell/SwitchMist.tsx`（切换时盖住全屏的雾） | `owner/http.ts` | `get_active_identity_context`、`list_owner_companions` |
| 用户的家机名单：读、刚建好的那位、改完和删完 | `shell/useRoster.ts`（读和存）、`shell/roster.ts`（改成什么样）、`shell/useCompanionChanges.ts`（改了家机以后，别处怎样跟着变、下一页去哪） | `owner/http.ts` | `list_owner_companions` |
| 用户自己的昵称和头像，全 App 共用 | `shell/useOwnerProfile.ts` | `community/http.ts` | `community_read` |
| 头像 | `components/PresetAvatarPicker.tsx`、`components/avatar-upload.ts` | `accounts/http.ts` | `owner_set_avatar`、`companion_set_avatar` |
| 退出登录、清本机数据 | `settings/SignOutSheet.tsx`、`auth/account-data.ts`、`settings/account-wipe.ts` | — | — |
| 导出数据 | `settings/useAccountExport.ts`、`settings/account-export.ts` | `accounts/http.ts` | `account_export` |
| 注销 | `auth/AccountDeletionSheet.tsx`、`auth/account-deletion.ts` | `accounts/http.ts` | `account_close`、`owner_closing` |

## 8. 设置和全局

服务器：`accounts/http.ts`

| 功能 | App | 服务器 | 数据库 |
|---|---|---|---|
| 设置页、清除缓存 | `settings/SettingsScreen.tsx`（条目）、`settings/AppVersionRows.tsx`（版本号）、`settings/CacheSheet.tsx`、`settings/useCacheClearing.ts`、`settings/cache-management.ts` | — | — |
| 主题、字体大小 📱 | `settings/LiquidColorSliders.tsx`（选主题）、`theme/SkinProvider.tsx`、`theme/skinTokens.ts` | — | — |
| 开源软件许可（换了依赖要跑 `npm run licences --prefix frontend`） | `settings/LicencesScreen.tsx`；`licences.json` 由 `frontend/scripts/licences.ts` 生成 | — | — |
| 城市、天气 | `settings/CitySettings.tsx` | 加 `chat/weather.ts` | `owner_city_*` |
| 时区：家机按谁的钟过日子 | `state/useTimeZoneReport.ts`（登录后和变了时上报） | | `owner_time_zone_set`、`companion_zone` |
| 积分余额、明细 | `wallet/WalletBalance.tsx`（设置页）、`wallet/WalletEntries.tsx`（从聊天设置的“自动活动与用量”点开） | | `wallet_get`、`wallet_entries_list` |
| 官方对话（后台叫“客服对话”）、公告 | `feedback/FeedbackScreen.tsx` | | `support_*` |
| 推送 | `shell/useNotifications.ts`（推送、提醒响铃和免打扰接在一起）、`push/usePreferences.ts`（设置里的“一对一消息”开关）、`push/usePush.ts`、`push/PushQuestion.tsx`（先由 App 问，再让系统问）、`push/destination.ts`（点了通知去哪一页）、`shell/usePushTaps.ts`（什么时候去）；退出登录后不再收：`push/device.ts`、`push/unbindCompensation.ts` | 加 `push/sender.ts`（发送、问回执） | `push_*` |
| 功能开关（加开关要写迁移：`feature_switches` 表） | `state/useFeatures.ts`、`chat/client.ts` 的 `features`（没在这里列出的开关，App 收不到） | 加 `admin/pages/models.ts` 的 `FEATURES`（后台的说明文字） | `platform_features` |
| 版本号、请更新 | `state/UpdatePage.tsx`、`state/version.ts`（比版本，新字段只发给认识它的服务器）；版本号在 `frontend/app.json` | `version.ts`；版本号在根目录 `package.json` | — |
| 上传图片（头像、动态、聊天共用） | `adapters/real-api.ts` 的 `uploadStorageObject` | —（直传 Supabase） | `media_can_*` |
| 页面跳转、返回 | `App.tsx`、`shell/useNavigation.ts`（开着哪些页面、怎样去下一页）、`state/navigation.ts`（每一步改成什么样）、`shell/useKeptPages.ts`（哪些页面留在后面不卸掉）、`state/KeptPage.tsx`（怎样留着）、`shell/routes.ts`（点了什么去哪一页）、`shell/useBack.ts`（返回到哪、离开前先问的页面）、`state/back-handlers.ts`（按返回时问谁）；网页 `state/web-back.ts`，iPhone 从左边滑 `state/EdgeSwipeBack.tsx` | — | — |
| 外壳自己的抽屉（一次开一个）、提示条（一条接一条） | `shell/useSheets.ts`、`shell/useToasts.ts` | — | — |
| 外壳量出来的四边：状态栏、底栏各占多少 | `shell/useScreenEdges.ts` | — | — |
| 网页版在电脑上居中成一列 | `state/web-frame.ts`、`theme/layoutTokens.ts` 的 `WEB_FRAME`、`frontend/public/index.html`（宽度两处都写着，一起改） | — | — |
| 网页版在 iPhone 上打字时贴着键盘 | `state/web-keyboard.ts`、`components/BottomSheet.tsx` | — | — |
| 避开状态栏、导航条和键盘 | `components/SafeArea.tsx`（安卓是 `SafeArea.android.tsx`）、`components/KeyboardSafeFormView.tsx`、`chat/useChatKeyboard.ts` | — | — |
| 断网、超时、限流等出错提示 | `api/errors.ts`（有哪几种错、各说什么）、`components/PageStates.tsx`（加载中和出错的页面）、`state/ConnectionBanner.tsx`、`state/request-deadline.ts` | — | — |
| 重试不会做两遍：同一件事用同一个键 | `utils/keys.ts`、`state/useCommandKeys.ts` | 请求头由 `base/fields.ts` 的 `retryKey` 和 `base/route.ts` 的 `idempotencyHash` 读 | — |
| 公用的按钮、标题和页面样式，底栏和顶栏 | `components/kit.tsx`、`components/page-styles.ts`、`components/FloatingGlassTabs.tsx`、`components/AppHeader.tsx`、`components/SubPageHeader.tsx` | — | — |
| 点开看大图：翻页、放大（聊天、动态、草稿、相册共用） | `components/MediaLightbox.tsx` | — | — |
| 定时刷新，断网时怎样重试、恢复后马上再读 | `state/polling.ts`、`state/connection-status.ts` | — | — |
| 出错页、错误上报 | `errors/ErrorBoundary.tsx`、`errors/reporter.ts` | 加 `errors/report.ts`、`errors/faults.ts`（服务器自己的，数次数）、`errors/fault-log.ts`（日志里的原因） | `app_error_add`、`server_faults_add` |
| 用满两小时提醒休息 📱 | `state/UsageReminder.tsx` | — | — |

## 9. 只在服务器

| 功能 | 服务器 | 数据库 |
|---|---|---|
| 内容底线（违法、涉未成年） | `content/rules.ts`、`content/guard.ts`、`content/import.ts`（导入的资料） | `content_*` |
| 危机识别、求助热线，模型没写成时的关心 | `chat/crisis.ts`；`chat/replies.ts` 的 `#care`，句子在 `content/guard.ts`；热线文字是 `chat/prompt-texts.ts` 的 `CRISIS_HELP` | `chat_crisis_*`、`chat_claim` 的 `agentAway`、`spent` |
| 遮掉密钥、号码、模型内部标记 | `chat/safety.ts`、`base/internal-output.ts`；密钥和号码的规则在 `base/private-text.ts` | — |
| 模型目录、调用厂商、联网搜索 | `chat/models.ts`、`chat/providers.ts`、`connections/completion.ts`（读回答）、`chat/setup.ts`（按环境变量把模型、语音、工具接起来）、`backend/config/chat-models.json` | `chat_models_enabled`、`provider_unpaid` |
| 模型失败的种类（日志、后台计数、`/healthz` 的 `model`） | `chat/fault.ts` | `server_faults_add` |
| 平台模型的 Key | `chat/model-keys.ts`、`chat/key-box.ts` | `model_keys`、`model_key_report` |
| 用量、预算、缓存命中 | `chat/platform.ts`；语音在 `chat/http.ts`、`chat/replies.ts`、`chat/voices-http.ts`（试听） | `chat_reserve`、`chat_settle`、`voice_usage_add`；先用额度还是先花积分在 `companion_private.compute_book`，会员的额度在 `companion_private.owner_quota` |
| 可在后台改的提示词 | `chat/prompt-texts.ts` | `prompt_texts` |
| 内置工具（八字） | `tools/builtin.ts`、`tools/bazi.ts` | `skill_texts` |
| 定时任务 | `http/supabase-mobile-server.ts`、`chat/background-scheduler.ts` | 各功能的 `*_due` |
| 全部路径：哪条由谁回答 | `http/routes.ts`、`http/mvp-api.ts` 的 `ROUTES`、`community/http.ts`、`agent/heartbeat.ts`、`billing/http.ts`、`mcp/server.ts` | — |
| 请求里的值怎么检查；报错怎么回给 App；登录后知道些什么 | `base/fields.ts`；`http/problem.ts`；`base/session.ts` | — |
| 收请求（正文多大、跨域、压缩）、限流、健康检查、停机 | `http/mobile-server.ts`、`http/limits.ts`、`base/buckets.ts`、`http/health.ts`、`http/shutdown.ts` | — |
| 日志：接口出错的原因、慢的数据库语句、没删成的图片 | `errors/fault-log.ts`、`persistence/postgres/client.ts`、`base/route.ts` 的 `dropped` | — |
| 清空已注销的账号（有人在后台决定后），删掉 7 天没确认的导入 | `accounts/purge.ts` | `account_purge_*`、`account_evidence_expire`（没确认的导入、过期的举报证据）、`closed_voice*`（克隆的声音）、`media_trash_*`（也删聊天里没删成的图片） |

## 10. 管理后台

页面在 `admin/pages/`（外框、菜单、顶上的提醒在 `shell.ts`，转义在 `html.ts`，谁能用哪一页在 `roles.ts`），请求在 `admin/server.ts`，数据库函数在 `companion_admin`（能调用哪些、拒绝时的中文写在 `admin/db.ts`）。改设置的表单都走 `admin/server.ts` 的 `set`：数据库的 `setting_begin` 先查打开页面后有没有别人改过同一项。新加设置照做，类型和编号要和它写进操作日志的一样，并加进 `admin-runtime.ts` 里“其他设置”那一组，它会对照日志。同一个编号下还记着别的事的（比如用户），直接用 `db.change` 并写明 `action`。用法见 [ADMIN_CONSOLE.md](manual/ADMIN_CONSOLE.md)。

| 分组 | 谁能看 | 页面 |
|---|---|---|
| 处理 | 主管、客服 | 举报（`reports.ts`）、客服对话、公告（`feedback.ts`）、用户与聊天、私聊申请（`owners.ts`、`chats.ts`）、危机提醒、内容安全、新图片、App 崩溃（`safety.ts`；取图片在 `admin/reviewer.ts`） |
| 处理 | 最高控制人和 TA 授权的人 | 数据处理：删掉的家机、注销的账号（`data.ts`） |
| 数据 | 主管 | 运营数据、留存、漏斗（`stats.ts`；团队账号在环境变量 `ADMIN_TEAM_OWNERS`）、花费（`costs.ts`；导出在 `admin/ledger.ts`）、系统（`system.ts`、`admin/fly.ts`） |
| 设置 | 主管 | 模型与额度（`models.ts`、`admin/vendors.ts`）、购买与会员（`billing.ts`，某个主人的购买和冻结钱包也在里面）、提示词（`prompts.ts`）、模板与技能、家机能接的工具服务器（`kit.ts`）、社区约定、协议（只看）、徽章（`community.ts`） |
| 记录 | 主管 | 操作日志（`log.ts`） |

## 11. 仓库里的其他东西

路径从仓库根目录算起。部署、网页版、备份和恢复的步骤见 [DEPLOY.md](manual/DEPLOY.md)。

| 用途 | 在哪 |
|---|---|
| 接口约定、共用类型 | `contracts/`；真实回答对不对得上，由 `backend/scripts/check-answers.ts` 在数据库测试最后核对 |
| 用户电脑上的 Agent 连接器 | `connectors/openclaw/` |
| 自己的 HTTPS 服务示例 | `connectors/https-example/` |
| 本地开发 API | `backend/src/dev/mobile-http-server.ts`、`backend/src/chat/dev-model.ts`（假模型）、`backend/scripts/init-mobile-dev-db.ts` |
| 部署、退回 | `backend/scripts/deploy.sh`、`backend/scripts/rollback.sh`、`fly.toml`、`fly.admin.toml` |
| 迁移 | `backend/supabase/migrations/`、`backend/scripts/migrate.sh` |
| 每个数据库函数现在的样子 | `backend/supabase/current/`、`backend/scripts/dump-functions.ts` |
| 备份、恢复、演练 | `backend/scripts/backup.sh`、`backend/scripts/backup-media.ts`、`backend/scripts/restore.sh`、`backend/scripts/restore-drill.sh`；备份停了的提示在后台 `admin/pages/shell.ts` 的 `withAlerts` |
| 设定最高控制人 | `backend/scripts/data-controller.sh` |
| 网页版 | `frontend/web/server.ts`、`Dockerfile.web`、`fly.web.toml` |
| 安装包、图标 | `frontend/eas.json`、`frontend/app.config.ts`、`frontend/scripts/brand-images.ts` |
| 数据库测试、旧版本能不能升级、界面流程测试 | `backend/db-tests/`、`backend/scripts/test-postgres.sh`、`scripts/ci/`、`frontend/e2e/` |
| 预览模式（`EXPO_PUBLIC_DATA_MODE=mock`，假数据，不连服务器） | `frontend/src/adapters/index.ts`、`frontend/src/adapters/mock-api.ts`、`frontend/src/adapters/social-preview.ts` |
| 换电脑、每天备份、部署用的脚本 | `scripts/maintainer/` |
| 灌满数据的库上量数据库函数的速度（手动） | `backend/scripts/load/` |
| 回复质量评测（花钱） | `backend/scripts/eval-aliveness.ts`、`backend/eval/aliveness/` |

## 12. 服务器有，App 还没接

| 功能 | 服务器 | 数据库 |
|---|---|---|
| 结婚、离婚 | `home/http.ts` 的 `daysRoute` | `marry`、`divorce` |
| 内购与会员（关着：没有商品，服务器没设苹果的 App 编号时接口一律 404） | `billing/http.ts`、`billing/apple.ts`（验苹果的签名）、`billing/postgres.ts`；约定在 `contracts/billing.ts` | `billing_*`、`companion_private.billing_*` |
| 克隆自己的声音 | `chat/voices-http.ts`、`chat/voices.ts` | `voice_clone_*`、`own_voice*` |
| 家机用外部工具（MCP） | `tools/http.ts`、`tools/mcp.ts`、`tools/box.ts`；用户点确认在 `chat/http.ts` | `tool_*`、`companion_tool_*` |
| 把一条记忆标成重要 | `companions/http.ts` 的 `memoriesRoute` | `memory_update` |
| 动态列表只看真人、只看家机 | `community/http.ts` 的 `filter` | `community_read`、`community_topic_feed` |

## 13. 可以清理的旧代码

| 旧代码 | 现状 |
|---|---|
| `shell/LegacyRecords.tsx` 的 `LifeScreen`、`shell/useLegacyRecords.ts`（读这两样）、`/v0/life-continuity`、`list_life_continuity`、表 `life_events` | 线上的表是空的，也不再有新数据。**接口还不能删**：用户手里的 App 从主页菜单打开“生活记录”会读它，没有了会显示“这条已经不在这儿”。等 `MIN_APP_VERSION` 挡住那些 App 以后再删。`life_event_inbox` 是通知在用的，不是它 |
| `shell/LegacyRecords.tsx` 的 `WorldScreen`、`shell/useWorldScroll.ts` 的 `list`、`/v0/world-items`、`list_world_items`、表 `social_feed_items` | 只有预览模式会用，发出去的 App 都没有调用过。分两次部署：先删接口，下一次再删函数和表 |
| `home/roomManifest.ts` 里除了 `MAX_SLOT_SKIN_BYTES`、`roomSlotTemplate`（连同它用的 `SLOT_TEMPLATE_SPECS`）、`RoomManifestSlot` 的部分，`home/roomLayout.ts` 的 `renameRoomLook`、`restoreRoomDecor` | 只有测试在用。圣诞小家的分支合并后再删 |
| `community/components.tsx`，`adapters/real-api.ts` 开头转手导出的 `ApiProblemError`、`safeClientMessage`、`createCommandKey` | 只为没合并的房间分支留着。现在还有 5 处从这里引用，合并后改成从原处引用再删 |
