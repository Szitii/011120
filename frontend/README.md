# 家机社区 App

Expo / React Native 客户端。四个主入口是「社区」「小家」「消息」「我的」。服务端的身份、权限与数据以 [接口契约](../contracts/openapi/v0.yaml) 为准。

- [后端接口与测试环境](../docs/FRONTEND_HANDOFF.md)
- [前后端待办与联调清单](../docs/FRONTEND_BACKEND_HANDOFF.md)
- 代码放在哪：[App 怎么分层、每一页从哪个文件读起](../docs/design/ARCHITECTURE.md#app)；某个功能在哪几个文件，查[功能地图](../docs/FEATURE_MAP.md)

## 连接测试环境

需要 Node.js 24+。在仓库根目录执行 `cd frontend && npm ci`。将测试项目的配置填入 `frontend/.env`：

```dotenv
EXPO_PUBLIC_DATA_MODE=real
EXPO_PUBLIC_API_BASE_URL=https://api.example.test
EXPO_PUBLIC_SUPABASE_URL=https://your-test-project.supabase.co
EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=your-test-publishable-key
```

执行 `npx expo start --go --lan`，在同一局域网用 iPhone 扫码。使用测试账号登录。设备需要能访问配置中的 API 和 Supabase。生产导出使用 `real`，应用随包只接收 Supabase 的客户端公开 Key。

- `mock` 用于本地预览。启动方式为 `EXPO_PUBLIC_DATA_MODE=mock npm start`。
- `dev` 用于本地开发后端和测试数据。Windows 可以从仓库根目录运行 `powershell -ExecutionPolicy Bypass -File .\scripts\start-mobile-dev.ps1`。脚本需要 Docker，负责启动本地数据库、API 和 Expo。

## 验证

在 `frontend/` 中运行：

```bash
npm run check
npm run export:ci
npm run export:web:ci
npm run e2e
```

`npm run e2e` 导出网页版，在本机的 Chrome 里真的点一遍：登录、四个 Tab、聊天、发动态、添加家机、设置与协议、页面出错。接口由 `e2e/fake-api.ts` 扮演，按契约类型回答，不需要后端和数据库，全程几分钟；只跑一份写 `npm run e2e -- chat`。控制台里的报错、没接住的异常和被内容策略拦下的请求都算失败。失败时截图和录像在 `test-results/`，用 `npx playwright show-trace <trace.zip>` 看。

同一套流程也能对着真的后端跑。准备一个空的 PostgreSQL 数据库，在仓库根目录启动开发接口，再从 `frontend/` 运行：

```bash
export DATABASE_URL=postgresql://… COMPANION_SOCIAL_DEV_DATABASE=1
npm run dev:mobile:db:init
MOBILE_DEV_HOST=127.0.0.1 MOBILE_DEV_PORT=19141 npm run dev:mobile:api
# 另开一个终端，在 frontend/ 里：
E2E_LIVE=1 npm run e2e -- journeys
```

界面改了文字或入口，对应的流程要一起改。加接口时，`e2e/fake-api.ts` 只补流程用得到的回答。

全仓检查从仓库根目录运行 `npm run check`。真实账号会话、跨设备权限与发布联调参考[后端部署手册](../docs/manual/DEPLOY.md)和[接口说明](../docs/FRONTEND_HANDOFF.md)。

真机验收时记录提交 SHA 和 iOS 版本，覆盖登录与切换账号、四个 Tab、家机入驻、小家动作和日记、消息及通知。切换账号后检查私有相册、草稿、会话和家机列表的隔离。

## 网页版

给没有安装包的人用，功能和 App 相同，收不到系统通知。根目录的 `Dockerfile.web` 在构建时导出一次，把接口和 Supabase 的地址写进文件，再由 `web/server.ts` 提供静态文件；`fly.web.toml` 是部署设置。

- 页面只能运行自己的脚本，只能连接构建时写明的两个地址（内容安全策略在 `web/server.ts` 的 `contentPolicy`）。要连新的服务器，得改 `WEB_CONNECT` 并重新构建。
- iPhone 需要 iOS 16.4 或更高版本（代码里有更旧的 Safari 不认识的正则写法）。运行不了的浏览器会停在首屏，几秒后显示说明。电脑的 Chrome 试得最全，iPhone 只在模拟器的 Safari 里试过，安卓没有试。
- 登录状态存在浏览器里，与手机上一样保持登录。退出登录会清掉。
- 浏览器的返回键（安卓从屏幕边缘滑）和 App 里安卓的返回键一样，一层一层退，退完才离开（`src/state/web-back.ts`）。新页面照常用 `BackHandler`，不用另写。
- 窗口有 600 宽（平板、电脑）时，界面居中成 430 宽的一列（`WEB_FRAME`，`public/index.html` 里写着同样两个数）。`useWindowDimensions` 给的是这一列的宽度；拿触摸的 `pageX` 去摆弹层、和宽度比时，要先减去 `frameLeft()`；按窗口高矮排版时用 `useWebHeight()`，安装包里是 `undefined`（都在 `src/state/web-frame.ts`）。
- 图标、主屏幕名称和首屏在 `public/`。

本机预览：`npm run export:web:ci`，再 `WEB_CONNECT="<接口地址> <Supabase 地址>" node --experimental-strip-types web/server.ts dist-web-ci`，打开 `http://localhost:8080`。

## 安装包

- 版本号只改 `app.json` 的 `version`，商店包和网页版都从这里取。安装包的构建号由 EAS 自动递增。
- `eas.json` 有三种：`development`（连开发机）、`preview`（内部分发，安卓是 APK）、`production`（TestFlight 和商店）。应用标识 `IOS_BUNDLE_IDENTIFIER`、`ANDROID_PACKAGE`、项目号 `EAS_PROJECT_ID` 和三项 `EXPO_PUBLIC_*` 地址由 EAS 的环境变量给，缺了或写错会在构建前报出来（`app.config.ts`）。
- 第一次打 `development` 包时，EAS 会提示安装 `expo-dev-client`，同意即可。
- 图标和启动图是暂用图，怎么换见 `assets/brand/README.md`。
- 用到新的权限或收集新的数据时，`app.json` 里的权限说明和 `privacyManifests` 要一起改。
