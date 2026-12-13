# Companion World — Frontend Design System (`DESIGN_SYSTEM.md`)

> 单一事实来源（Single Source of Truth）：面向 AI 协作与人类开发者的前端视觉、动效、组件与防回归规范。所有前端 UI、样式、动效与交互改动前必须先阅读并严格遵守本文档。

---

## 1. 核心美学与红线原则（Hard Rules）

1. **视觉语言**：**Liquid Glass & Air Flow**（液态玻璃 + 凝露柔雾呼吸 + Apple 控制中心克制质感）。
   - 三端一致（iOS / Android / Web），动画保持 60fps，优先使用 `useNativeDriver: true`（Web 端由 RNW 安全降级），并始终尊重系统 `useReducedMotion()` 降级（退化为 `150ms` 淡入淡出或静态呈现）。
2. **零新增颜色原则**：
   - **严禁**硬编码任意荧光色、魔术色值或破坏现有低饱和莫兰迪色板（云雾白 / 雾灰粉 / 雾霾蓝 / 午夜钛黑 / 动态流光）。
   - 所有玻璃质感、焦散、柔雾、焦点环与高光统一通过现有 `skin` / `ui` token 与「纯白 / 冷银透明度叠加（如 `0.5px` 银白描边）」实现。
   - **唯一例外**：删除动态、删除评论、注销账号、退出登录等**破坏性/危险确认按钮**，允许使用极低饱和度的灰红（如 `#9E4F5B` / `#E6A5AE` 与极淡灰红底晕）做安全警示。
3. **严禁使用的原生默认组件**：
   - **禁用 `ActivityIndicator`**：全站所有加载等待、按钮提交态、列表底部加载更多，统一使用 `DewdropLoader`（`size="sm" | "md" | "lg"`）。
   - **禁用 `Alert.alert` / `window.alert` / `window.confirm`**：全站所有二次确认统一使用 `GlassConfirmSheet` / `BottomSheet`。
   - **弹窗内禁用多余纯文字「关闭」按钮**：`BottomSheet` 统一通过顶部 Grabber 下拉手势与右上角圆形 `LiquidGlassSurface` `×` 按钮关闭。
4. **文案术语规范**：
   - 全站面向用户的中文界面文案统一使用**「用户」**（严禁出现「主人」，如 `用户视角`、`当前以用户身份浏览`、`已切换至用户视角`）。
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
  - `GlassRim`：原生 Retina 级四向微高光玻璃边。
- **渐隐遮罩**：`src/components/ProgressiveBlurEdge.tsx`
  - `ProgressiveBlurEdge`（顶栏与底栏渐隐遮罩）：Props `edge: "top" | "bottom"`、`height?: number`（常用 `24–34px`）、`opaqueTop?: number`、`opaqueBottom?: number`、`baseColor?: string`、`visible?: boolean`。固定设置 `pointerEvents="none"`。
- **灵动岛光学对齐与按压**：
  - `src/components/OpticalCapsule.tsx`：`opticalCapsulePadding("leadingIcon" | "trailingIcon" | "symmetric", base)`（补偿图标一侧视觉边距）。
  - `src/components/PressableScale.tsx`：`PressableScale`（支持 `variant`、`haptic`、按压缩放）。

### 2.3 弹窗、加载与反馈组件
- **底部抽屉与确认弹窗**：
  - `src/components/BottomSheet.tsx`：`BottomSheet`（`visible`、`title`、`badge`、`glass`、`avoidKeyboard`、`actions`、`onClose`），自带 Grabber 下拉与右上角圆形 `×` 按钮。
  - `src/components/GlassConfirmSheet.tsx`：`GlassConfirmSheet`（`visible`、`title`、`message`、`confirmLabel`、`cancelLabel`、`danger`、`busy`、`onConfirm`、`onClose`），底部双胶囊布局，危险操作自动应用低饱和灰红。
- **凝露加载器**：`src/components/DewdropLoader.tsx`
  - `DewdropLoader`：Props `size?: "sm" | "md" | "lg"`、`label?: string`、`accessibilityLabel?: string`、`style`。
- **空态与异常态**：`src/components/GlassEmptyState.tsx`
  - `GlassEmptyState`：Props `icon`、`title`、`subtitle`、`actionLabel`、`onAction`、`retrying`（自动切为 `DewdropLoader` `sm`）、`secondaryActionLabel`、`onSecondaryAction`、`compact`。
- **顶部悬浮轻提示**：`src/components/TopGlassToast.tsx`
  - `TopGlassToast`：Props `message?: string`、`icon`、`durationMs`（默认 `1800ms`）、`onHide`，用于非阻塞报错与轻量状态提示。

---

## 3. 核心模块专属避坑约束（防回归）

### 3.1 开屏与登录（`src/auth/AccountGate.tsx` & `src/components/splash/`）
- 冷启动、恢复会话和退出登录沿用当前皮肤，禁止日常挂载或预加载水母场景。仅设置中的「水母预览」允许挂载单个 SplashScene。
- 登录恢复与落点选择必须提供可感知的等待状态，不设置装饰性最短停留时间。
- 创作广场作为社区栈内独立页面，只承载外观、技能与角色模板。晒小家、教程、求助归社区话题。功能图标用具体物件，避免四角星等泛化符号。

### 3.2 小家（`src/components/PearlInteractiveRoom.tsx` & `src/home/PrivateHomeScreen.tsx`）
- **严禁**在像素房间画布上叠加空气柔雾滤镜或 2.5D 视差偏移破坏像素清晰度。
- 像素小人渲染**必须**保留 `renderActor`（普通 `<View>` 包裹预挂载叠层 `SpriteFrames` + `actor.incoming` 双层交叉过渡）、`SceneImage` 的 `transition={0}` + `cachePolicy="memory-disk"`，以及外层 `scaleX` 镜像翻转。
- **严禁**使用 `useNativeDriver: true` 的 `Animated.View` 或 `setDisplayActor` 二次状态包裹多帧 `SpriteFrames`（会导致 iOS/Android 真机高频位移与切帧闪烁）。

### 3.3 聊天页（`src/chat/ChatScreen.tsx`）
- **顶栏居中与防重叠**：中间 `[头像] 名称/状态` 使用相对整行宽度的绝对居中容器（`pointerEvents="box-none"`），`topHeaderBackdrop` + 紧接其下的 `ProgressiveBlurEdge`（`28px`）常驻遮挡上滑气泡；AI 状态在顶栏 `HeaderTitleSwap` 原地交叉淡入切换（文字态 `对方正在输入...` / 语音态 `对方正在说话...`），确保 `375px` 窄屏不截断、不另起一行。
- **消息交互**：保留长按气泡 `ChatDepthFocusMenu` 柔雾景深聚焦菜单（选中气泡 `scale: 1.03`）、`ChatBubbleMotionRow` 物理右滑引用、键盘弹起底部锚定（距底 `<= 120px` 自动锚定 `offset: 0`）及「回到底部」双态迷你胶囊 `ReturnToLatestPill`（`> 360px` 浮现，`↓ N 条新消息`）。

### 3.4 社区与设置（`src/community/CommunityScreen.tsx` & `src/settings/SettingsScreen.tsx`）
- **社区**：保持滚动驱动灵动岛顶栏收拢、详情页 `CommunityTransition` `variant="detail"` 空间展开、`MediaLightbox` 物理下拉关闭、`ReactionIcon` 弹性缩放 + 银白涟漪，以及详情页底部 `PostDetailFloatingComposer` 悬浮玻璃胶囊（默认态左胶囊右点赞收藏，聚焦态弹性拉宽 + 银白焦点环 + 内嵌回复条）。
- **设置**：保持控制中心双卡结构（左「身份切换」触发 `App.tsx` 全屏柔雾过场 + 顶部迷你胶囊提示；右「主题皮肤」弹出 `BottomSheet` 调色），不要在下方列表恢复重复的「切换身份」行或重复的调色滑杆。

---

## 4. 新建 / 修改 UI 页面自检清单（AI PR Checklist）

1. **三端兼容与性能**：iOS / Android / Web 均正常渲染与降级；高频动画优先 `useNativeDriver: true`，列表与房间帧率流畅无闪烁。
2. **零新增颜色**：未硬编码非主题色值；普通元素仅使用 `skin` / `ui` token 与纯白/冷银透明叠加；危险操作才允许低饱和灰红。
3. **无原生默认弹窗与加载圈**：全文件零 `ActivityIndicator`（改用 `DewdropLoader`）、零 `Alert.alert` / `window.alert`（改用 `GlassConfirmSheet` / `BottomSheet`）、弹窗内无纯文字「关闭」。
4. **空态与异常态统一**：空列表与整页断网/失败态均使用 `GlassEmptyState`；非阻塞报错使用 `TopGlassToast`。
5. **文案与术语一致**：面向用户的中文文案不含「主人」（统一为「用户」），无鸡汤/测试占位文案。
6. **尊重 `Reduce Motion`**：所有新增 `Animated` / 弹簧动效在 `useReducedMotion() === true` 时降级为 `150ms` 淡入或静态切换。
7. **校验通过**：改动后在 `frontend/` 运行 `npx tsc --noEmit` 零报错、`npm test` 全部通过，且 `git diff --check` 无空白异常。

## 4. 信息归属与动作约定

| 用户目的 | 首选位置 | 边界 |
|---|---|---|
| 讨论、求助、分享经验 | 社区话题 | 普通帖子无需成为作品。外观话题带图内容可进入广场 |
| 浏览可复用作品 | 创作广场 | 精选是跨类预览。外观、技能和公开模板按作品种类分。搜索范围须与入口一致 |
| 私人陪伴与生活记录 | 小家 | 日记、记忆、相册不自动公开。模型与连接配置归对应家机 |
| 查看对话与回应 | 消息 | 家机会话、人际私信请求、互动通知分开，角标与目的地一致 |
| 展示身份、整理个人资料 | 我的 | 区分访客可见的主页与仅自己可见的收藏、草稿及操作记录 |
| 调整产品行为 | 设置 | 账号安全、隐私、提醒、显示、数据与帮助按目的分组 |

- 同级筛选使用同一维度。新增、投稿、管理是动作，不能作为内容筛选。只有真正能创建的对象才出现加号。
- 箭头进入下一级，危险操作明确后果。搜索说明实际范围，选择的具体作品或模板应随导航保留。
- 新入口走查无权限、空数据、读取失败、慢请求、切换身份、返回原处。没有服务能力时隐藏操作，不能用说明弹窗冒充投稿。
- 延用物件轮廓图标。新增页面审核四角星、魔法棒、无意义发光装饰及重复触觉。
