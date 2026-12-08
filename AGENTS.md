# Repository Agent Guidelines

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
