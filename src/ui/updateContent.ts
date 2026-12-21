/**
 * User-facing release notes for the one-time update page. Notes are cumulative
 * from the baseline below; the page only lists versions newer than the version
 * the user last acknowledged (or newer than the baseline for older data).
 */

export const UPDATE_NOTICE_BASELINE = '3.1.0'

export interface UpdateRelease {
  version: string
  title: string
  items: string[]
}

/** Newest first: the page opens with what changed in the running version. */
export const UPDATE_RELEASES: UpdateRelease[] = [
  {
    version: '4.0.1',
    title: '修复钉住档案的两个问题',
    items: [
      '修复从牧场双击牛马打开的档案点图钉后整份档案消失的问题：桌面舞台首次加载时不再误清空刚钉住的档案。',
      '修复在牧场里钉住档案时纸张跳到屏幕正中的问题：钉住的档案现在会原地出现在牧场档案所在的位置。',
    ],
  },
  {
    version: '4.0.0',
    title: '更换为 Tauri 2 宿主：更小、更轻',
    items: [
      '桌面宿主由 Electron 45 更换为 Tauri 2（Rust 宿主 + 系统 WebView2）：单个 pen.exe 约 10 MB，不再打包 Chromium；目前提供 Windows 版。',
      '关闭牧场窗口时会同时销毁桌面上的舞台并退出进程：不再留下占住单实例锁的后台进程，再次启动也不会没有反应。',
      '修复最小化牧场窗口后仍能听到牧场声音的问题：最小化与还原现在按真实的窗口状态静音、恢复。',
    ],
  },
  {
    version: '3.8.0',
    title: '使用指南改版：操作按场景分组',
    items: [
      '使用指南删去「牧场上的几样东西」与「声音与小贴士」，常用操作按场景分为牧场与牛马圈、牛马、档案与草料、钉住的档案、全局五组。',
      '草料清单的 Enter 新增、Tab 缩进与 Shift+Tab 取消缩进说明并入「档案与草料」组。',
      '设置里的使用指南说明同步改为「上手步骤与常用操作」。',
    ],
  },
  {
    version: '3.7.1',
    title: '钉住档案改为点击唤醒',
    items: [
      '钉在屏幕上的档案不再鼠标移入就恢复不透明并展开标题：只有鼠标移入并点一下纸面，它才醒来。',
      '鼠标移出纸面后重新收起标题、回到保存的透明度，再移入也需要再点一下；在工具栏或清单里输入、拖动或缩放时保持展开。',
      '按住 Ctrl 穿透时纸面保持安静；使用指南已同步更新。',
    ],
  },
  {
    version: '3.7.0',
    title: '跨事项擦除、缩进复制与方向键调整',
    items: [
      '草料清单支持拖选跨多条事项后按 Backspace 精确擦除：选区覆盖的文字一起删除，被擦空的事项直接删除并把子级提升一级，只剩一行时保留空行。',
      '拖选跨层级的多行复制时，复制出的文字按每深一级 4 个空格缩进（相对选区里最浅的一行），粘贴到别处仍能看出父子关系。',
      '档案里 ↑/↓ 改为在光标所在的一条草料内移动，文字折行时逐显示行切换；在事项之间切换改用 Ctrl+↑/↓（macOS 上 ⌘+↑/↓）。',
    ],
  },
  {
    version: '3.6.0',
    title: '拖动改圈与拖去牧场赶走',
    items: [
      '把一头牛马从牛马圈拖到另一个牛马圈，松开就成为那个圈的牛马；拖动时目标圈会用虚线亮起落点，松手后它落在放下的位置。',
      '赶走不再藏在档案工具栏：把圈里的牛马拖到圈外的牧场空地松手，会先弹框确认；取消则它仍留在原圈。',
      '确认弹框去掉了顶部的撕纸波浪边，改为干净的直边。',
    ],
  },
  {
    version: '3.5.0',
    title: '草料同级排序、穿透预览与更紧凑的档案',
    items: [
      '档案草料清单支持 Alt+↑/↓ 在同级内移动：子级随行、层级不变，移动后光标仍留在当前行。',
      '按住 Ctrl 划过钉住的档案时，纸面临时淡到 20%，看清即将点击的底层窗口；正在编辑的档案保持不透明，松开 Ctrl 立即恢复。',
      '档案可以缩得更小：高度最小到内容区正好一行草料（普通档案 360×122，钉住档案 360×114）。',
    ],
  },
  {
    version: '3.4.0',
    title: '钉住档案收起标题时保留正常纸边',
    items: [
      '钉住的档案空闲时，标题区随纸的上边缘一起向下收起：上边缘保留正常的边框、圆角、缝线与阴影，原来的标题区域完全透明、点击会穿透到桌面。',
      '收起与展开只移动纸的上边缘，清单的位置、大小和滚动位置始终不变；在工具栏内输入或正在拖动／缩放时保持展开。',
    ],
  },
  {
    version: '3.3.0',
    title: '钉纸透明度、Ctrl 穿透与更利落的标题栏',
    items: [
      '钉住档案可调透明度（20%–100%），每张独立保存；鼠标悬停时自动恢复不透明（按住 Ctrl 时除外）。',
      '按住 Ctrl 时，钉住的纸保持当前透明度并暂时让出鼠标：点击会直接落到纸下方的窗口；松开 Ctrl 恢复。拖动、缩放或拖拽牛马期间不会触发。',
      '鼠标离开纸面后，标题与工具栏自动收起，移回后恢复。',
      '设置图标改为三条横线；新手引导结尾改为指向设置里的使用指南。',
    ],
  },
  {
    version: '3.2.0',
    title: '跨屏放养、设置与更安静的桌面',
    items: [
      '屏幕覆盖层支持多显示器与跨屏拖拽，不同屏幕可以各钉一张档案。',
      '放养气泡改为念未完成事项，并修复牛马对顶；提醒舞台不再出现在任务栏。',
      '新增设置与使用指南，声音开关统一管理；进圈后可用 Tab 切换牛马圈；新手引导精简为五步并新增「钉在屏幕」。',
    ],
  },
]

/** Parse the numeric dotted prefix of a version (tolerates a leading v). */
function versionParts(value: string): number[] {
  return value
    .trim()
    .replace(/^v/i, '')
    .split(/[.+-]/)
    .slice(0, 3)
    .map((part) => {
      const parsed = Number.parseInt(part, 10)
      return Number.isFinite(parsed) ? parsed : 0
    })
}

/** Numeric three-part comparison: negative, zero, or positive. */
export function compareVersions(a: string, b: string): number {
  const left = versionParts(a)
  const right = versionParts(b)
  for (let index = 0; index < 3; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0)
    if (difference !== 0) return difference > 0 ? 1 : -1
  }
  return 0
}

/**
 * Releases to show for this launch. A missing marker falls back to the
 * baseline so long-time users see the complete 3.1.0+ story once; once a
 * version is acknowledged only later releases are listed.
 */
export function updateReleasesFor(
  currentVersion: string,
  lastSeenVersion: string | null,
): UpdateRelease[] {
  const requestedFloor =
    lastSeenVersion && lastSeenVersion.length > 0
      ? lastSeenVersion
      : UPDATE_NOTICE_BASELINE
  const floor =
    compareVersions(requestedFloor, UPDATE_NOTICE_BASELINE) < 0
      ? UPDATE_NOTICE_BASELINE
      : requestedFloor
  return UPDATE_RELEASES.filter(
    (release) =>
      compareVersions(release.version, floor) > 0 &&
      compareVersions(release.version, currentVersion) <= 0,
  )
}
