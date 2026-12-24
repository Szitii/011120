# 暂用图

这里和 `public/icons/` 里的图标、启动图都是**临时画的**，不是正式品牌。图案是登录页那颗圆光，颜色取自主题色板，由 `scripts/brand-images.ts` 生成（`npm run brand:images`，需要本机装有 Chrome）。

定名、有了正式图标后，用同样的文件名和尺寸换掉这些 PNG，再删掉那个脚本。`icon.png` 不能有透明区域；`adaptive-*.png` 的图案要留在中间三分之二内，安卓会把边缘裁掉；`notification.png` 只能是白色加透明。
