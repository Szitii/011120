# Companion World — Frontend Design System (`DESIGN_SYSTEM.md`)

> 前端视觉、交互和防回归索引。按改动对象查阅。第 3 节记录当前实现，待验方案不当作已签字设计。

---

## 1. 视觉与交互约束

1. **视觉语言**采用 Liquid Glass × Soft Precision。玻璃用于浮动导航、独立输入控件和弹层。正文、普通消息和长列表以清晰为先，避免逐行实时模糊和厚重外壳。保持轻盈低饱和、留白和自然层次。
   - 三端一致（iOS / Android / Web），动画保持 60fps，优先使用 `useNativeDriver: true`（Web 端由 RNW 安全降级），并始终尊重系统 `useReducedMotion()` 降级（退化为 `150ms` 淡入淡出或静态呈现）。
2. **零新增颜色原则**：
   - 使用主题 token，保留云雾白中性、雾灰粉、雾霾蓝及动态昼夜主题。界面不硬编码高饱和颜色。
   - 所有玻璃质感、焦散、柔雾、焦点环与高光统一通过现有 `skin` / `ui` token 与「纯白 / 冷银透明度叠加（如 `0.5px` 银白描边）」实现。
   - **唯一例外**：删除动态、删除评论、注销账号、退出登录等**破坏性/危险确认按钮**，允许使用极低饱和度的灰红（如 `#9E4F5B` / `#E6A5AE` 与极淡灰红底晕）做安全警示。
3. **严禁使用的原生默认组件**：
   - **禁用 `ActivityIndicator`**：全站所有加载等待、按钮提交态、列表底部加载更多，统一使用 `DewdropLoader`（`size="sm" | "md" | "lg"`）。
   - **禁用 `Alert.alert` / `window.alert` / `window.confirm`**：全站所有二次确认统一使用 `GlassConfirmSheet` / `BottomSheet`。
   - **弹窗内禁用多余纯文字「关闭」按钮**：`BottomSheet` 统一通过顶部 Grabber 下拉手势与右上角圆形 `LiquidGlassSurface` `×` 按钮关闭。
4. **文案术语规范**：
   - 全站面向用户的中文界面文案统一使用**「用户」**（严禁出现「主人」，如 `用户视角`、`当前以用户身份浏览`、`已切换至用户视角`）。
   - 人设、记忆等写给家机看的原文里称用户为「主人」，照原样显示，并用 `ownerWordNote`（`src/onboarding/import-card.ts`）的一句话说明指的是谁。
   - 底层代码变量名、TypeScript 类型与 API 契约字段（如 `owner`、`ownerId`、`OWNER`）保持不变。

---

## 2. 基础 Token 与通用组件清单

### 2.1 主题、布局与动效 Token
- **主题引擎与色板**：
  - `src/theme/SkinProvider.tsx`：`SkinProvider`、`useSkin()`（导出 `skin`、`ui`、`selectedPreset`、`setSkinById`、`setDynamicSkin`、`textSize`）、`useThemedStyles(createStyles)`
  - `src/theme/skinTokens.ts`：`BUILTIN_SKINS`（`default` / `glacier` / `pearl` / `titanium`）、`deriveDynamicSkin(hue, tone)`、`themePalette(skin)`（生成 `ui` token）、`GLASS_MATERIAL`
  - `src/theme/layoutTokens.ts`：`CHROME`、`RADIUS`（`pill` / `roomFrame` / `cardOuter` / `cardInner` / `control` / `chip`）、`SPACING`、`SOFT_SURFACE_SHADOW`
- **动效与触觉**：
  - `src/theme/motionTokens.ts`：`MOTION_SPRING`（`snappy` / `smooth` / `liquid` / `gentle`）、`motionTokens`、`REDUCED_MOTION_FADE_MS`（`150`）、`useReducedMotion()`、`animateWithMotion(...)`
  - `src/utils/haptics.ts`：`hapticSelection()`（切换 Tab/身份/筛选）、`hapticImpactLight()`（点赞/发送/重试/回到底部）、`hapticImpactMedium()`（长按气泡/身份切换）、`hapticSoft()`（抽屉弹出/回弹）。Web 端自动安全空降级。

### 2.2 玻璃、遮罩与胶囊对齐
- **液态玻璃表面**：`src/components/LiquidGlassSurface.tsx`
  - `LiquidGlassSurface`：Props `glass?: boolean`、`variant?: "chrome" | "capsule" | "sheet" | "popover"`、`tint?: "light" | "dark"`、`blur?: boolean`、`borderRadius?: number`。
  - 输入框和铺满父级的玻璃并排放时，给 `TextInput` 写上 `position: "relative"`：网页上它默认没有定位，会被玻璃盖住，打的字是糊的。
  - `GlassRim`：原生 Retina 级四向微高光玻璃边。
- **渐隐遮罩**：`src/components/ProgressiveBlurEdge.tsx`
  - `ProgressiveBlurEdge`（顶栏与底栏渐隐遮罩）：Props `edge: "top" | "bottom"`、`height?: number`（常用 `24–34px`）、`opaqueTop?: number`、`opaqueBottom?: number`、`baseColor?: string`、`visible?: boolean`。固定设置 `pointerEvents="none"`。
- **灵动岛光学对齐与按压**：
  - `src/components/OpticalCapsule.tsx`：`opticalCapsulePadding("leadingIcon" | "trailingChevron" | "balanced", base)`（补偿图标一侧视觉边距）。
  - `src/components/PressableScale.tsx`：`PressableScale`（支持 `variant`、`haptic`、按压缩放）。
  - `src/components/kit.tsx`：`CommunityButton`（带文字的按钮，`primary` / `selected` / `glass`）、`SecondaryHeading`、`useCommunityStyles`。各页面都用，不只社区。

### 2.3 弹窗、加载与反馈组件
- **底部抽屉与确认弹窗**：
  - `src/components/BottomSheet.tsx`：`BottomSheet`（`visible`、`title`、`badge`、`glass`、`avoidKeyboard`、`actions`、`onClose`），自带 Grabber 下拉与右上角圆形 `×` 按钮。
  - `src/components/GlassConfirmSheet.tsx`：`GlassConfirmSheet`（`visible`、`title`、`message`、`confirmLabel`、`cancelLabel`、`danger`、`busy`、`onConfirm`、`onClose`），底部双胶囊布局，危险操作自动应用低饱和灰红。
  - `src/components/AppModal.tsx`：`Modal`。自己写全屏页或浮层时用它，不直接用 React Native 的 `Modal`：iOS 不能在一个弹层上再开一个，自动弹出的提醒靠它知道现在要等。
  - `src/state/useUnaskedSheet.ts`：没人点、自己弹出来的弹层都用它（两小时提醒、到点提醒和推送的询问）。正在打字、录音或开着别的弹层时打不开，过一会儿再试；同一时间只有一个。
- **避开系统栏和键盘**：
  - `src/components/SafeArea.tsx`：`SafeAreaView`。不从 `react-native` 拿：那一个在安卓上什么都不避开。
  - `src/components/KeyboardSafeFormView.tsx`：带输入框的整页都用它，两种手机都会让出键盘；自己有滚动列表时加 `fixedContent`。
  - 选了一项才在下面冒出来的内容用同一个文件里的 `OpensInSight` 包住：矮的手机上会自己滚到看得见的位置。
  - 网页上多行输入框默认固定两行高：加上 `src/components/web-field.ts` 的 `growingField`，才会跟着字数长高。
- **凝露加载器**：`src/components/DewdropLoader.tsx`
  - `DewdropLoader`：Props `size?: "sm" | "md" | "lg"`、`label?: string`、`accessibilityLabel?: string`、`style`。
- **空态与异常态**：`src/components/GlassEmptyState.tsx`
  - `GlassEmptyState`：Props `icon`、`title`、`subtitle`、`actionLabel`、`onAction`、`retrying`（自动切为 `DewdropLoader` `sm`）、`secondaryActionLabel`、`onSecondaryAction`、`compact`。
- **页面兜底**：`src/errors/ErrorBoundary.tsx`
  - `PageBoundary`：一页画不出来时，在原位换成「重试 / 回到首页」，其余页面照常可用。`TabDepthTransition` 与 `CommunityTransition` 已内置，其它二级页面由 `App.tsx` 统一包裹，新页面不必再加。整个 App 出错由 `AppBoundary` 接住。
- **返回**：`src/state/EdgeSwipeBack.tsx`
  - 页面要自己处理返回（先问一句、先收起菜单），用 `BackHandler.addEventListener("hardwareBackPress", …)`。安卓返回键、网页返回键和 iPhone 从左边滑都走它。左边 20 点以内不要放横向拖动。
- **留在后面的页面**：`src/state/KeptPage.tsx`
  - 点开下一页时不卸掉、回来还在原处的页面，在 `App.tsx` 里都用它包着。页面藏起来时，它的弹层（`AppModal`）跟着收起，回来再出现。
- **顶部悬浮轻提示**：`src/components/TopGlassToast.tsx`
  - `TopGlassToast`：Props `message?: string`、`icon`、`topOffset`、`onHide`，用于非阻塞报错与轻量状态提示。停留时间按字数算（`noticeTime`），最短 1.8 秒，出现时会被读屏念一次。

---

## 3. 核心模块专属避坑约束（防回归）

### 3.1 开屏与登录（`src/auth/AccountScreen.tsx` & `src/auth/AccountGate.tsx`）
- 冷启动、恢复会话和退出登录沿用当前皮肤，禁止日常挂载或预加载水母场景。设置中仅保留主题选择和实时调色。
- 登录恢复与落点选择必须提供可感知的等待状态，不设置装饰性最短停留时间。
- 有没有家机，打开 App 都先到小家：没有家机时，那一页就是「带入已有家机／新建家机」。家机名单读取失败或超过 1.2 秒时留在社区。
- 协议勾选（`LegalConsentBoxes`）默认不勾，「用户协议和隐私政策」与「敏感信息和境外存储」分成两个勾，每份标题都能点开全文。
- 进不去 App 的整页（年龄、协议）都用 `AccessPage`：不管什么原因，官方支持、导出数据、退出登录、注销账号一直可用。
- 冷启动连不上服务器时，先用这台手机存着的登录、身份和家机名单打开，后台继续问（`src/auth/last-identity.ts`）。只有服务器明确拒绝（停用、年龄、协议、登录失效）才换成整页；没有得到回答不能当成被退出登录，也不能当成功能关闭。
- 退出登录会清掉没发出去的消息和草稿，任何入口都先问一句：设置页自己问，其它地方由 `AccountGate` 统一问。

### 3.2 小家（`src/components/PearlInteractiveRoom.tsx` & `src/home/PrivateHomeScreen.tsx`）
- **严禁**在像素房间画布上叠加空气柔雾滤镜或 2.5D 视差偏移破坏像素清晰度。
- 像素小人渲染**必须**保留 `renderActor`（普通 `<View>` 包裹预挂载叠层 `SpriteFrames` + `actor.incoming` 双层交叉过渡）、`SceneImage` 的 `transition={0}` + `cachePolicy="memory-disk"`，以及外层 `scaleX` 镜像翻转。
- **严禁**使用 `useNativeDriver: true` 的 `Animated.View` 或 `setDisplayActor` 二次状态包裹多帧 `SpriteFrames`（会导致 iOS/Android 真机高频位移与切帧闪烁）。

### 3.3 聊天页（`src/chat/ChatScreen.tsx` & `src/chat/screen/`）
- **顶栏**头像与昵称无框居中，消息在标题区域不可见，遮罩从顶栏下沿开始渐隐，具体高度由 `src/chat/ChatSurface.tsx` 的 `CHAT_HEADER_FADE` 定义。保留 HeaderTitleSwap 状态切换，窄屏不遮挡操作。输入控件分开，保留波形与清晰气泡。
- **AI 标识**：昵称下面常驻一行小字（`src/chat/ai-identity.ts`），一对一和群聊都有，不随「正在输入」切换而隐藏，也不能关。家机的语音在气泡里用一行小字标明「AI 合成语音」，长按详情和导出的聊天截图里也有。
- **消息交互**：保留长按气泡 `ChatDepthFocusMenu` 柔雾景深聚焦菜单（选中气泡 `scale: 1.03`）、`ChatBubbleMotionRow` 物理右滑引用、键盘弹起底部锚定（距底 `<= 120px` 自动锚定 `offset: 0`）及「回到底部」双态迷你胶囊 `ReturnToLatestPill`（`> 360px` 浮现，`↓ N 条新消息`）。

### 3.4 社区与设置（`src/community/` & `src/settings/SettingsScreen.tsx`）
- **社区新开一页**：外框和顶栏用 `PageFrame`、`PageHeader`，列表用 `PageList`，出错的话用 `usePageErrors`，不另写一套（怎么读见 `usePageRead.ts`）。
- **返回时留在原处**：四个主页面、搜索、通知、关注与粉丝，以及最近三页社区页（动态、主页、话题）打开过就留在后面，用 `KeptPage`（`src/state/KeptPage.tsx`）藏起来，不卸掉。藏着的页面不发请求，变化等回到前面再读（`src/state/useWhenShown.ts`）；重读按原来的页数读（`src/community/read-pages.ts`）。
- **社区**按 W53 待验布局，身份头像、推荐、关注、创作、搜索与加号同排。「创作」打开独立的创作广场，「＋」直接发动态。保留详情页 `CommunityTransition` `variant="detail"` 空间展开、`MediaLightbox` 物理下拉关闭、`ReactionIcon` 弹性缩放 + 银白涟漪，以及详情页底部 `PostDetailFloatingComposer` 悬浮玻璃胶囊（默认态左胶囊右点赞收藏，聚焦态弹性拉宽 + 银白焦点环 + 内嵌回复条）。
- **设置**采用原生分组行，身份切换与主题皮肤各保留一处。主题用调色盘图标，进入新页面或编辑面板的行统一显示右箭头。云雾白预设圆球在浅底仍须可辨认，危险确认与直接动作不带跳转箭头。

---

## 4. 新建 / 修改 UI 页面自检清单（AI PR Checklist）

1. **三端兼容与性能**：iOS / Android / Web 均正常渲染与降级；高频动画优先 `useNativeDriver: true`，列表与房间帧率流畅无闪烁。
2. **零新增颜色**：未硬编码非主题色值；普通元素仅使用 `skin` / `ui` token 与纯白/冷银透明叠加；危险操作才允许低饱和灰红。
3. **无原生默认弹窗与加载圈**：全文件零 `ActivityIndicator`（改用 `DewdropLoader`）、零 `Alert.alert` / `window.alert`（改用 `GlassConfirmSheet` / `BottomSheet`）、弹窗内无纯文字「关闭」。
4. **空态与异常态统一**：空列表与整页断网/失败态均使用 `GlassEmptyState`；非阻塞报错使用 `TopGlassToast`。
5. **文案与术语一致**：面向用户的中文文案不含「主人」（统一为「用户」），无鸡汤/测试占位文案。
6. **尊重 `Reduce Motion`**：所有新增 `Animated` / 弹簧动效在 `useReducedMotion() === true` 时降级为 `150ms` 淡入或静态切换。
7. **校验**遵循仓库 AGENTS.md 的完成标准，只记录实际运行过的检查与未验证项。

## 5. 信息归属与动作约定

| 用户目的 | 首选位置 | 边界 |
|---|---|---|
| 讨论、求助、晒小家、分享教程 | 社区话题 | 普通帖子无需成为作品。外观话题带图内容可进入广场 |
| 浏览可复用作品 | 创作广场 | 外观、技能、角色模板按作品类型分类。搜索范围与当前分类一致，不增加空泛总览 |
| 私人陪伴与生活记录 | 小家 | 日记、记忆、相册不自动公开。模型与连接配置归对应家机 |
| 查看对话与回应 | 消息 | 已接受私信与家机会话混排。陌生请求折叠，互动通知单独查看，角标与目的地一致 |
| 展示身份、整理个人资料 | 我的 | 区分访客可见的主页与仅自己可见的收藏、草稿及操作记录 |
| 调整产品行为 | 设置 | 账号安全、隐私、提醒、显示、数据与帮助按目的分组 |

- 同级筛选使用同一维度。新增、投稿、管理是动作，不能作为内容筛选。只有真正能创建的对象才出现加号。
- 箭头进入下一级，危险操作明确后果。搜索说明实际范围，选择的具体作品或模板应随导航保留。
- 新入口走查无权限、空数据、读取失败、慢请求、切换身份、返回原处。没有服务能力时隐藏操作，不能用说明弹窗冒充投稿。
- 图标采用具体物件轮廓，避免四角星、魔法棒、无意义发光与重复触觉。
