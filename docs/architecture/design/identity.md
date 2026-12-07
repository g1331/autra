# Identity

本篇属于[设计系统](README.md)；token 定义在根目录 [DESIGN.zh-CN.md](../../../DESIGN.zh-CN.md)。

身份资产与 UI 语义色分离。布局、中性壳层、主行动色及对象／结果角色保持独立；品牌图形色彩不铺入通用控件，也不代表额外产品能力。不使用 AUTOSAR 官方商标。

## 矢量母版与构型

正式可编辑纯矢量品牌母版位于 `ui/public/logo-app.svg`（`viewBox="0 0 128 128"`，全部定义使用 `autra-*` 语义前缀，零模糊滤镜）：

- **双层旋转棱光外框**：底层蓝紫红渐变圆角矩形（`-7°`）叠前置橙红紫渐变圆角矩形（`+8°`），在浅深背景上均保持明确外廓。
- **深曜石内芯**：居中圆角方核（`#14161E` 至 `#050609`，`rx="16"`），承载高对比主体并隔离外部背景干扰。
- **光谱汽车主体与暖白双大灯**：内芯裁切区（`autra-core-clip`）内以沿用原车几何轮廓的纯矢量 `evenodd` 路径构建炽橙→绯红→魅紫光谱车体（`autra-car-body`：`#FF9500` → `#FE2857` → `#D61E88` → `#A020F0`），车窗采用透空裁切露出深曜石底色，并配以暖白双大灯（`autra-car-lamp`：`#FFFFFF` → `#FFE8D9`）；全程纯矢量路径与线性渐变，无内嵌位图，不使用模糊或阴影滤镜。

## 透明 RGBA 规范与统一派生

所有栅格图标均由 `ui/public/logo-app.svg` 统一高质量透明底栅格化派生，必须为真实 8-bit RGBA（`color_type == 6`），四角及外缘保持 `alpha == 0`，不带白色承载底、黑边或图形裁切，并在浅深背景与 16、32、64、128 CSS px 尺寸下保持轮廓可辨：

- **工作台与网页图标**：`ui/public/logo-app.png`、`ui/public/logo-workbench.png` 与 `ui/public/logo-workbench-dark.png` 均由矢量母版直接导出为 512×512 透明 RGBA PNG；三者共用同一深曜石内核高对比构型，保留既有浅／深路径以兼容工作台主题切换，主题切换时不重置未应用的输入。
- **Tauri 多平台桌面图标**：`src-tauri/icons/` 下的 6 个正式资产（`32x32.png`、`128x128.png`、`128x128@2x.png`、`icon.png` 512×512、`icon.ico` 多尺寸 Windows ICO、`icon.icns` macOS ICNS）统一由矢量母版 1024×1024 透明 RGBA 临时母图经 `@tauri-apps/cli`（`tauri icon`）派生；`icon.ico`／`icon.icns` 不声称随系统主题自动切换。
