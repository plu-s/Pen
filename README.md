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

当前宿主为 **Tauri 2（Windows）**：需要 Node.js 22.12+（建议 24 LTS）、Rust 工具链（stable，MSVC 目标）以及 Windows 10/11 上的 WebView2 Runtime（Win11 内置）。

```bash
npm install
npm run dev        # 启动 Tauri 开发窗口（Vite HMR + Rust 宿主）
npm test           # 纯函数 / 文档校验 / 仓库单元测试（vitest）
npm run rust:test  # Rust 宿主单元测试（cargo test）
npm run typecheck  # TypeScript 类型检查
```

构建与打包：

```bash
npm run build:web    # 仅构建渲染层到 dist/（index.html + overlay.html）
npm run build        # Tauri 生产构建：内嵌 dist/ 并生成 Windows 安装包
npm run package:win  # 同 build，产出 release 目录下的安装包
```

- 宿主代码在 `src-tauri/`（Rust），渲染层在 `src/`、`shared/`、`desktop/`；两者通过 `shared/protocol.ts` 与 `src-tauri/src/protocol.rs` 定义的命令和事件通信。
- 数据目录解析顺序：`PEN_DATA_DIR` 环境变量 → exe 同级的 `PenData/`（便携使用）→ `%APPDATA%\Pen`。写入先落临时文件再替换主文件，并保留 `.bak` 与每日快照。
- 产物体积：单个 `pen.exe` 约 10 MB（依赖系统 WebView2，不再打包 Chromium）。

## 技术

- Tauri 2（Rust 宿主）+ React 19 + TypeScript + Vite + Zustand + Framer Motion；牛、马、牧场主、木栏、木牌全部是手写 SVG，纸面用 DOM + CSS 渐变与颗粒，音效由 Web Audio 现场合成，没有音频资源文件。
- 宿主独占持久化：`renderer` 是纯内存编辑区，`desktop/tauri.ts` 通过 Tauri 命令（`save_document`、`archive_state` 等）与事件（`pen:*`）暴露与原先 preload 相同的契约；领域模型与校验在 `shared/` 与 `src-tauri/src/{ranch,protocol}.rs` 两侧保持一致；关闭前由宿主触发渲染层 flush。
- 安全：生产环境经 `tauri://localhost` 内嵌资源加载并附带 CSP；每个命令在校验发送方窗口 label（牧场 / 舞台）后才执行；导航仅允许内置协议与本地开发地址；单实例运行。
- 渲染与性能：牛马是轻量状态机（吃草—短途游走—避让，另有吃饱休息），肢体与细节动画交给 CSS；静态草地装饰启动时一次性栅格化为 2048×1365 的 WebP 纹理；平移／缩放期间暂停模拟与滤镜，镜头用「目标值 + requestAnimationFrame 缓动」以光标为锚点。
- 屏幕覆盖层：宿主按显示器维护透明、置顶的舞台窗口（无 `WS_EX_NOACTIVATE` 之外的边框，自绘标题栏）；WebView2 没有 Electron 的指针转发，因此宿主以独立线程轮询全局光标（`src-tauri/src/{sensor,win32}.rs`），通过 Tauri Channel 把坐标与 Ctrl 状态推给舞台，舞台据此用 `elementFromPoint` 决定点击穿透/接收；档案钉住、跨屏拖拽、Ctrl 让路与失焦合上等状态机全部在 `src-tauri/src/host.rs` 中，与 Electron 版逐条对应。
- 草料清单是扁平数组（`id`/`text`/`done`/`level`，level 0–2），体型由完成比例推导（`animalProgress` / `animalScale`），不含持久化的 `scale`；档案尺寸与透明度按牛马保存。
