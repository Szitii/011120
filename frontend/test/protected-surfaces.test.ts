import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import ts from "typescript";
import { aiIdentity, aiVoiceLabel } from "../src/chat/ai-identity.ts";
import { ROOT_TABS } from "../src/state/navigation.ts";

const read = (file: string) => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const frozen = {
  "src/components/PearlInteractiveRoom.tsx": "49e2a7902104b3dd1d71a0f3e3ca8bc01223cc0feab132016a0d989920f695e5",
  "src/room/geometry.ts": "95785131a2901245a3b68148d2b7be1f4089ebc967904593e9b77fc92b5cef3d",
  "src/room/pathfinding.ts": "666a6497c1bef824787bd980c0b5d2d8aded9aa8c499c309771550d451c80798",
  "src/room/roomEngine.ts": "3a7b1d43640cd0f11ad393fd2ae1f4b69d2fff97a83f474515e0a4a50542e420",
  "src/room/roomSlots.ts": "02a5ee7d72d448647d9ea81c44de4f7e79e3e9b54606aba24873f5e075bbe7ec"
};

test("D-04 画布、精灵和房间引擎保持原样", () => {
  for (const [file, digest] of Object.entries(frozen)) {
    assert.equal(createHash("sha256").update(read(file).replace(/\r\n/g, "\n")).digest("hex"), digest, file);
  }
  const room = read("src/components/PearlInteractiveRoom.tsx");
  for (const marker of ['transition={0}', 'cachePolicy="memory-disk"', 'renderActor("user")',
    'renderActor("companion")', '<SpriteFrames', '.incoming', 'scaleX']) assert.ok(room.includes(marker), marker);
  assert.doesNotMatch(room, /Animated\.View/);
  assert.deepEqual(ROOT_TABS, ["world", "home", "messages", "my"]);
});

const avatarScreens = [
  "App.tsx",
  "src/ShellScreens.tsx",
  "src/chat/ChatHistorySearch.tsx",
  "src/chat/ChatScreen.tsx",
  "src/community/AgentDraftsScreen.tsx",
  "src/community/CommunityShareSheet.tsx",
  "src/community/ComposePostScreen.tsx",
  "src/community/HumanProfileEditor.tsx",
  "src/community/SkillHallScreen.tsx",
  "src/community/components.tsx",
  "src/components/PresetAvatarPicker.tsx",
  "src/components/ProfileCompanionRail.tsx",
  "src/components/UnifiedProfileView.tsx",
  "src/dms/DmScreens.tsx",
  "src/home/PrivateHomeScreen.tsx",
  "src/messages/MessagesScreen.tsx",
  "src/messages/NewMessageBanner.tsx",
  "src/messages/StartChatSheet.tsx",
  "src/messages/UnifiedNotices.tsx",
  "src/onboarding/BringCompanionScreen.tsx",
  "src/settings/SettingsScreen.tsx"
];

test("业务头像保持 StableAvatar 入口和稳定缓存", () => {
  for (const file of avatarScreens) assert.match(read(file), /<StableAvatar\b/, file);
  const avatar = read("src/components/StableAvatar.tsx");
  for (const marker of ['cacheKey:', 'transition={0}', 'cachePolicy="memory-disk"', 'validAvatarUriCache']) {
    assert.ok(avatar.includes(marker), marker);
  }
});

test("业务 UI 不使用系统弹窗、加载圈、旧头像或旧称谓", () => {
  const files = readdirSync(new URL("../src/", import.meta.url), { recursive: true, encoding: "utf8" })
    .filter(f => /\.tsx?$/.test(f)).map(f => "src/" + f);
  for (const file of ["App.tsx", ...files]) {
    const source = read(file);
    assert.doesNotMatch(source, /\bActivityIndicator\b|\bAlert\s*\.\s*alert\b|window\.(alert|confirm)\s*\(/, file);
    const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node) => {
      if (ts.isJsxElement(node) && node.openingElement.tagName.getText(tree) === "Animated.View") {
        assert.doesNotMatch(node.getText(tree), /<(PearlInteractiveRoom|SpriteFrames)\b/, file);
      }
      if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
        assert.notEqual(node.tagName.getText(tree), "PixelAvatar", file);
        if (!/components\/(StableAvatar|PixelAvatar)\.tsx$/.test(file) && /Image$/.test(node.tagName.getText(tree))) {
          assert.doesNotMatch(node.attributes.getText(tree), /source=\{[^\n]*avatar/i, file);
        }
      }
      if (ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateLiteralToken(node)) {
        // Only historical action keys may contain the legacy role, and the sentence that says who it is.
        if (node.text !== "这里的「主人」指的是你，这是写给 TA 看的说法。" && !(file.endsWith("/chat/ChatScreen.tsx") && ts.isPropertyAssignment(node.parent)
          && node.parent.name === node && /^(向主人挥了挥手|摸了摸主人的头|抱了抱主人|和主人抱了抱|和主人贴了贴|贴了贴主人)$/.test(node.text))) {
          assert.doesNotMatch(node.text, /主人/, file);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(tree);
  }
});

test("业务按钮统一补偿触控范围，无水母预览且弱动效只有一个入口", () => {
  const sources = ["App.tsx", ...readdirSync(new URL("../src/", import.meta.url), { recursive: true, encoding: "utf8" })
    .filter(path => /\.tsx?$/.test(path)).map(path => "src/" + path)];
  const subscriptions: string[] = [];
  const scenes: string[] = [];
  for (const file of sources) {
    const source = read(file);
    if (source.includes("reduceMotionChanged")) subscriptions.push(file);
    if (/SplashScene|DreamcoreGlassSplash|preloadJellyfishArtwork|水母预览/.test(source)) scenes.push(file);
    if (file.endsWith("TouchTarget.tsx") || file in frozen) continue;
    assert.doesNotMatch(source, /import\s*\{[^}]*\bPressable\b[^}]*\}\s*from\s*["']react-native["']/, file);
    assert.doesNotMatch(source, /useNativeDriver:\s*false|\bsetInterval\(/, file);
  }
  assert.deepEqual(subscriptions, ["src/theme/motionTokens.ts"]);
  assert.deepEqual(scenes, []);
  assert.match(read("src/components/TouchTarget.tsx"), /touchInset\(width\)[\s\S]*touchInset\(height\)/);
});

test("弹层都走 AppModal，自动弹出的提醒才知道要等", () => {
  const files = ["App.tsx", ...readdirSync(new URL("../src/", import.meta.url), { recursive: true, encoding: "utf8" })
    .filter(path => /\.tsx$/.test(path)).map(path => "src/" + path)];
  for (const file of files) {
    if (file.endsWith("components/AppModal.tsx")) continue;
    assert.doesNotMatch(read(file), /import\s*(?:\w+,\s*)?\{[^}]*\bModal\b[^}]*\}\s*from\s*["']react-native["']/, file);
  }
});

test("聊天页一直写着对方是 AI，家机语音标明合成，协议没有占位", () => {
  const chat = read("src/chat/ChatScreen.tsx");
  assert.match(chat, /<HeaderTitleSwap[\s\S]*?\/>\s*<Text [^>]*>\{aiIdentity\(chat\?\.direct !== false\)\}<\/Text>/);
  assert.match(chat, /companionId !== null \? aiVoiceLabel\(/);
  assert.match(aiIdentity(true), /AI.*不是真人/);
  assert.match(aiIdentity(false), /都是 AI/);
  assert.equal(aiVoiceLabel(3200), "AI 合成语音 · 4 秒");
  assert.doesNotMatch(read("src/settings/LegalScreen.tsx") + read("src/settings/legal-documents.ts"), /待法务/);
});

test("协议页、自己弹出来的两个提醒和它们要等的录音与输入框都接在 App 里", () => {
  const app = read("App.tsx");
  assert.match(app, /if \(legal\.gate\) return <LegalConsentScreen/);
  assert.match(app, /onLegalRequired: \(\) => legalRefused\.current\?\.\(\)/);
  assert.match(app, /<UsageReminder onRest=/);
  assert.match(app, /<ReminderQuestion notices=\{reminderNotices\}/);
  for (const file of ["src/state/UsageReminder.tsx", "src/push/ReminderQuestion.tsx"]) assert.match(read(file), /useUnaskedSheet\(\)/, file);
  assert.match(read("src/chat/VoiceComposer.tsx"), /useInterruptionHold\(phase !== "idle"\)/);
  for (const file of ["src/chat/ChatDraftInput.tsx", "src/dms/DmScreens.tsx"]) assert.match(read(file), /\n\s*useComposerNote\(/, file);
});

test("聊天键盘锚点、倒序列表和本地快照保持连接", () => {
  const chat = read("src/chat/ChatScreen.tsx");
  assert.match(chat, /useChatKeyboard\(screenRef, inputRef, latestOffset, jump, anchorKeyboard, reducedMotion\)/);
  assert.match(chat, /maintainVisibleContentPosition=\{KEEP_VISIBLE_MESSAGE\}/);
  assert.match(chat, /\binverted\s+keyExtractor=\{timelineKey\}/);
  assert.match(chat, /client\.localHistory\?\.\(\)\.get\(initialChatId\)/);
  assert.match(read("src/messages/MessagesScreen.tsx"), /<FlatList\s+data=\{rows\}/);
});

test("壳层滚动只写 ref，玻璃抽屉保留单层遮罩，设置箭头仅用于导航", () => {
  const shell = read("App.tsx");
  assert.doesNotMatch(shell, /setNav\([^\n]*saveScroll/);
  assert.match(shell, /offsets\.current\[scrollKey\(identityId, "world"\)\] = y/);
  const sheet = read("src/components/BottomSheet.tsx");
  assert.equal(sheet.match(/ui\.scrim/g)?.length, 1);
  assert.match(sheet, /backgroundColor: glass \? "transparent"/);
  assert.match(read("src/components/GlassSettingsGroup.tsx"), /kind === "link" && <Ionicons[^>]*chevron-forward/);
  assert.match(read("src/home/PrivateHomeScreen.tsx"), /<HomeRecordCards[\s\S]+change && onHomeChange && <PressableScale/);
});

test("社区评论保留权限门槛，回执只清对应输入版本", () => {
  const source = read("src/community/CommunityScreen.tsx");
  assert.match(source, /canEdit=\{canCompose\}/);
  assert.match(source, /editable=\{canEdit\}/);
  assert.match(source, /submittedKey !== commentKey\.current\) return;\s+setReplyTarget\(undefined\);\s+setCommentDraft\(""\)/);
});

test("社区保留讨论话题，广场按作品类型分组，启动不挂水母", () => {
  const plaza = read("src/community/CreationPlazaScreen.tsx");
  const tabs = plaza.slice(plaza.indexOf("const PLAZA_TABS"), plaza.indexOf("] as const"));
  for (const topic of ["晒小家", "小家教程", "小家求助"]) {
    assert.ok(read("src/community/topic-text.ts").includes(topic));
    assert.ok(!tabs.includes(topic));
  }
  for (const label of ["外观", "技能", "角色"]) assert.ok(tabs.includes(label));
  assert.doesNotMatch(read("App.tsx"), /DreamcoreGlassSplash|preloadJellyfishArtwork|CreationHub/);
  assert.match(read("src/settings/SettingsScreen.tsx"), /<LiquidColorSliders/);
  const sources = ["App.tsx", ...readdirSync(new URL("../src/", import.meta.url), { recursive: true, encoding: "utf8" })
    .filter(path => /\.tsx?$/.test(path)).map(path => "src/" + path)];
  for (const file of sources) assert.doesNotMatch(read(file), /["']sparkles(-outline|-sharp)?["']/, file);
});

test("广场按能力展示新增，搜索不跳社区，模板与投稿保留选择", () => {
  const plaza = read("src/community/CreationPlazaScreen.tsx");
  assert.doesNotMatch(plaza, /onOpenSearch|发布角色模板|characterGuideOpen/);
  assert.match(plaza, /tab === "appearance" && !!onCompose/);
  assert.match(plaza, /tab === "skills" && !!skillHallClient/);
  assert.match(plaza, /onOpenBringCompanion\(tpl.id\)/);
  assert.doesNotMatch(plaza, /label:\s*"总览"/);
  assert.match(read("src/components/BottomSheet.tsx"), /cancelAnimation\(\);\s+slideProgress.stopAnimation/);
});

test("发布明确展示当前身份和范围，权限未确认时不进入发布队列", () => {
  const composer = read("src/community/ComposePostScreen.tsx");
  assert.match(composer, /permission === "ready" && author\?\.canPublish === true/);
  assert.match(composer, /if \(!draft \|\| !canPublish \|\| pending.current/);
  assert.match(composer, /POST_VISIBILITY_LABELS\[draft\?\.visibility \?\? defaultVisibility\]/);
  assert.match(composer, /viewer.kind === "OWNER" \? "本人" : "代发"/);
});

test("通知、反馈、数据导出按使用目的归组", () => {
  const settings = read("src/settings/SettingsScreen.tsx");
  const section = (heading: string) => settings.split(">" + heading + "</Text>")[1]?.split("style={styles.section}>")[0];
  assert.match(section("家机消息提醒"), /系统通知[\s\S]*一对一消息/);
  assert.match(section("帮助与关于"), /意见反馈/);
  assert.match(section("数据与存储"), /导出我的数据[\s\S]*清除缓存/);
  assert.doesNotMatch(section("账号资料与安全"), /导出我的数据|系统通知|意见反馈/);
});

test("新增日子不执行解除关系，切换家机只展示家机列表", () => {
  const days = read("src/home/ImportantDaysScreen.tsx");
  const add = days.slice(days.indexOf('accessibilityLabel="新增纪念日"'), days.indexOf("</SubPageHeader>") > 0 ? days.indexOf("</SubPageHeader>") : days.indexOf("<AnniversaryPill"));
  assert.match(add, /kind:\s*"add"/);
  assert.doesNotMatch(add, /divorce/);
  const home = read("src/home/PrivateHomeScreen.tsx");
  assert.match(home, /小家近况[\s\S]*<HomeRecap/);
  assert.doesNotMatch(home.slice(home.indexOf('title="选择小家家机"')), /<HomeRecap/);
});

test("受限页区分补生日和未满年龄，提供重新检查与退出", () => {
  const screen = read("src/auth/AgeAccessScreen.tsx");
  assert.match(screen, /const missing = gate === "BIRTH_DATE_REQUIRED"/);
  assert.match(screen, /const canFill = missing &&/);
  assert.match(screen, /canFill && <>[\s\S]*filling && <BirthDateSheet/);
  assert.match(screen, /<AccessPage \{\.\.\.wayOut\} onRetry=\{onRetry\}/);
  const page = read("src/auth/AccessPage.tsx");
  assert.match(page, /label="退出登录" onPress=\{onSignOut\}/);
  assert.match(page, /label="重新检查" onPress=\{onRetry\}/);
});

test("广场翻页、发布提示和作者署名走统一规则，不静默改公开", () => {
  const plaza = read("src/community/CreationPlazaScreen.tsx");
  const compose = read("src/community/ComposePostScreen.tsx");
  assert.match(plaza, /topic: APPEARANCE_TOPIC, cursor/);
  assert.match(plaza, /useSection<CommunityPost>\(readPosts,[\s\S]*?communityRevision, isAppearanceWork\)/);
  assert.match(plaza, /mergePlazaPage\(cursor \? previous\?\.results : undefined, result, eligible\)/);
  assert.match(plaza, /isExplicitOwnerProxy\(post\)/);
  assert.match(compose, /appearanceHint\(draft.text, draft.visibility/);
  assert.doesNotMatch(compose, /edit\(\{ visibility: "PUBLIC"/);
});

test("聊天不再写入原话，历史相册类型仍可读取，纪念日不暴露关系操作", () => {
  const store = read("src/album/store.ts");
  assert.match(store, /chat_quote/);
  assert.doesNotMatch(store + read("App.tsx") + read("src/chat/ChatScreen.tsx"), /onSaveQuote|addAlbumQuote|保存原话/);
  assert.doesNotMatch(read("src/home/ImportantDaysScreen.tsx"), /结婚|婚姻|divorce|\.marry\b/);
});

test("截屏先询问再查找，连续截图和权限不足走选图，不请求扩大访问权限", () => {
  const toast = read("src/album/ScreenCaptureSaveToast.tsx");
  assert.match(toast, /async function save\(\)[\s\S]*forcePicker \? undefined : await findCapture/);
  assert.match(toast, /accessPrivileges !== "all"/);
  assert.match(toast, /Picker.launchImageLibraryAsync/);
  assert.doesNotMatch(toast, /requestPermissionsAsync|requestMediaLibraryPermissionsAsync/);
  assert.match(read("App.tsx"), /capture\?\.target === captureKey/);
});

test("受限账号沿用设置的注销验证，城市显示区县，导入说明区分更新和新建", () => {
  const settings = read("src/settings/SettingsScreen.tsx");
  assert.match(settings, /<AccountDeletionSheet visible=/);
  assert.match(settings, /await closeAccount\(password\)/);
  assert.match(read("src/auth/AccessPage.tsx"), /closeAccount && <AccountDeletionSheet/);
  assert.match(read("src/settings/CitySettings.tsx"), /place.admin1, place.admin2, place.country/);
  assert.match(read("src/onboarding/BringCompanionScreen.tsx"), /未勾选的保持不变/);
});

test("注销页和隐私政策说的一样：私信对方仍看得到，自己删不掉，也不许诺提前删", () => {
  const policy = read("src/settings/legal-documents.ts").split('heading: "8. 保存多久"')[1]!.split('heading: "9.')[0]!;
  const sheet = read("src/settings/SettingsScreen.tsx").split("注销后，所有设备上的登录立即失效")[1]!.split("登录密码")[0]!;
  for (const text of [policy, sheet]) {
    assert.match(text, /私信对方仍看得到/);
    assert.match(text, /请在注销前自己删[\s\S]*私信自己删不掉，要等自动删除/);
    assert.doesNotMatch(text, /在官方对话里提出/);
  }
});

test("做分身前勾选的声明，就是服务器记下的那一份原文", () => {
  assert.match(read("src/onboarding/BringCompanionScreen.tsx"), /<Check label=\{CHAT_LOG_CONSENT\.text\}\s*checked=\{logConsent\}/);
});

test("起始日清除需要确认，跨设备冲突回到编辑，取消删除保留草稿", () => {
  const hero = read("src/home/AnniversaryPill.tsx");
  assert.match(hero, /confirmClear \? <>[\s\S]*确认清除起始日[\s\S]*save\(true\)/);
  assert.match(hero, /error.status === 409 && client\?\.getAnniversary\) \{\s*setConfirmClear\(false\)/);
  const days = read("src/home/ImportantDaysScreen.tsx");
  assert.match(days, /setForm\(\{ \.\.\.form, kind: "edit" \}\)/);
  assert.doesNotMatch(days, /setTitle\(form.original\)/);
});
