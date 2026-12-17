# Pen · 牛马圈

一片给待办用的拟物牧场。

把项目与待办圈进牧场：牛马圈是一组事项，牛马是一条待办，草料清单勾得越多，牛马越大。除了在牧场里管理，还能把牛马**放养到桌面**自由散步，把档案**钉在屏幕上**随时查看，并按需**调节纸面透明度**，让桌面保持清爽。更完整的操作见右上角设置里的「使用指南」。

![牧场总览](docs/overview.png)

## 快速操作

| 操作 | 结果 |
| --- | --- |
| 单击牧场主 / Ctrl+F | 新建牛马圈 / 找牛马 |
| 双击牛马圈、围栏或圈牌 | 进入牛马圈 |
| 单击圈内「+」小牌 | 添一头牛马并打开档案 |
| 双击牛马 | 打开档案，在草料清单里逐条勾选 |
| 按住牛马拖出窗口 | 放养到桌面；拖到屏幕最外侧边缘收回 |
| 档案工具栏图钉 / 透明度按钮 | 钉在屏幕上随时查看 / 调节纸面透明度 |
| 牧场空地拖拽 / 滚轮 | 平移 / 缩放视野；F 回到全景，Esc 收起弹层 |

## 运行

需要 Node.js 22.12+（建议 24 LTS）；打包目标为 Windows 10/11 x64 与 macOS（Apple Silicon / Intel）。macOS 包需要在 macOS 上构建。

```bash
npm install
npm run dev        # 启动 Electron 桌面窗口（开发模式，带 HMR）
npm test           # 纯函数 / 文档校验 / 文件仓库单元测试
npm run typecheck
```

构建与打包：

```bash
npm run build        # 构建 main / preload / renderer 到 out/
npm run package      # 打包当前平台，使用本机 Electron，可离线
npm run package:win  # Windows 便携版到 release/（使用本机 Electron，可离线）
npm run package:mac  # macOS DMG + ZIP 到 release/（需在 macOS 上执行）
```

Electron 固定为 `45.6.0`：`package.json` 使用精确版本，`electron-builder.yml` 也显式指定 `electronVersion`；本平台打包直接使用本机 `node_modules/electron/dist`，不再另行下载（macOS 打包会按固定版本下载对应架构，首次需要网络，之后使用缓存）。

发布形态：

- **Windows**：`npm run package:win` 产出便携版 `release/Pen 牛马圈-<版本>-portable.exe`；复制到任意可写目录即可运行，首次运行会在 exe 旁边创建 `PenData`，升级时用新 exe 替换旧 exe、保留 `PenData` 即可。
- **macOS**：`npm run package:mac` 产出 `release/Pen 牛马圈-<版本>-arm64.dmg`、`-x64.dmg` 及对应 `.zip`；把 `Pen 牛马圈.app` 拖进「应用程序」。当前使用 ad-hoc 签名、未公证，首次启动若被 Gatekeeper 拦截，右键 →「打开」，或执行 `xattr -dr com.apple.quarantine "/Applications/Pen 牛马圈.app"`。
- 没有网页版，也没有自动更新；Windows SmartScreen 与 macOS Gatekeeper 都可能给出提示。

## 技术

- Electron 45 + React 19 + TypeScript + Vite + Zustand + Framer Motion；牛、马、牧场主、木栏、木牌全部是手写 SVG，纸面用 DOM + CSS 渐变与颗粒，音效由 Web Audio 现场合成，没有音频资源文件。
- 主进程独占持久化：`renderer` 是纯内存编辑区，`preload` 通过 `contextBridge` 暴露最小 API（同步 bootstrap、自动保存、退出前同步保存）；领域模型与校验在 `shared/`；写入先落临时文件再替换主文件，并保留 `.bak` 与每日快照。
- 安全：生产环境使用自定义 `app://` 协议加载构建产物并附带 CSP；`contextIsolation`、`sandbox` 开启，`nodeIntegration` 关闭，禁止外部导航与新窗口；单实例运行。
- 渲染与性能：牛马是轻量状态机（吃草—短途游走—避让，另有吃饱休息），肢体与细节动画交给 CSS；静态草地装饰启动时一次性栅格化为 2048×1365 的 WebP 纹理；平移／缩放期间暂停模拟与滤镜，镜头用「目标值 + requestAnimationFrame 缓动」以光标为锚点。
- 屏幕覆盖层：主进程按显示器维护透明、置顶、默认不可聚焦的舞台，用 `setIgnoreMouseEvents(true, { forward: true })` 保持点击穿透，只让牛马、气泡与屏幕档案接收点击；提醒由牧场渲染层每秒扫描 `reminderAt` 触发，钉住的档案作为运行期视图由舞台承载，不抢前台、不随窗口失焦合上。
- 草料清单是扁平数组（`id`/`text`/`done`/`level`，level 0–2），体型由完成比例推导（`animalProgress` / `animalScale`），不含持久化的 `scale`；档案尺寸与透明度按牛马保存。
