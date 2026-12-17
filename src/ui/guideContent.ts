/** Copy shared by the first-run guide and the in-app manual. */

export type GuideStepKey =
  | 'createPen'
  | 'addAnimal'
  | 'enterPen'
  | 'grazing'
  | 'pin'

export interface GuideStep {
  key: GuideStepKey
  label: string
  instruction: string
  detail: string
}

export const GUIDE_STEPS: GuideStep[] = [
  {
    key: 'createPen',
    label: '建圈',
    instruction: '点牧场主，选「新建牛马圈」',
    detail: '他会递出小菜单；给圈起个名字。',
  },
  {
    key: 'addAnimal',
    label: '添牛马',
    instruction: '点圈里的「+」，添一头牛马',
    detail: '在档案里起个名字再合上，它就会留下。',
  },
  {
    key: 'enterPen',
    label: '进圈',
    instruction: '双击圈里的空地，进圈看看',
    detail: '围栏或圈牌也可以；进去后左侧会挂出牛马纸签。',
  },
  {
    key: 'grazing',
    label: '放养',
    instruction: '按住牛马，把它拖出窗口',
    detail:
      '拖到应用窗口外的桌面上就放养了；想收回时，把屏幕上的它再拖到屏幕最外侧边缘。',
  },
  {
    key: 'pin',
    label: '钉在屏幕',
    instruction: '打开档案，点图钉钉在屏幕上',
    detail:
      '双击牛马打开档案，点工具栏的图钉；纸就会浮在桌面上，可以继续编辑。',
  },
]

export interface HelpAction {
  action: string
  result: string
}

export interface HelpGroup {
  title: string
  actions: HelpAction[]
}

export const HELP_GROUPS: HelpGroup[] = [
  {
    title: '牧场与牛马圈',
    actions: [
      {
        action: '双击圈内空地 / 围栏 / 圈牌',
        result: '进入牛马圈',
      },
      {
        action: '进圈后 Tab / Shift+Tab',
        result:
          '按牧场从上到下、从左到右的顺序切换上一个／下一个牛马圈（首尾循环）',
      },
      {
        action: '牧场上拖拽 / 滚轮',
        result: '平移 / 缩放视野',
      },
      {
        action: 'F',
        result: '回到整片牧场全景',
      },
      {
        action: 'Ctrl+F',
        result: '找牛马：搜索名字与草料',
      },
    ],
  },
  {
    title: '牛马',
    actions: [
      {
        action: '双击牛马',
        result: '进入它所在的圈并打开档案',
      },
      {
        action: '单击牛马',
        result: '选定并停下歇 5 秒；Esc 取消',
      },
      {
        action: '长按牛马',
        result: '设置暴躁值：按得越久越暴躁',
      },
      {
        action: '按住牛马拖出窗口',
        result: '放养到桌面；拖到屏幕最外侧边缘收回',
      },
      {
        action: '把圈里的牛马拖到另一个圈',
        result: '松开后改归那个圈；拖动时目标圈会亮起落点提示',
      },
      {
        action: '把圈里的牛马拖到圈外空地',
        result: '松开后弹出确认，确认即赶走，取消则留在原圈',
      },
    ],
  },
  {
    title: '档案与草料',
    actions: [
      {
        action: '档案里 Enter / Tab / Shift+Tab',
        result:
          '在当前行有内容时新增同级；Tab 缩进为子级（最多三级），Shift+Tab 取消缩进',
      },
      {
        action: '档案里 Ctrl+Enter（macOS ⌘+Enter）',
        result: '勾上／取消光标所在的一条草料',
      },
      {
        action: '档案里 ↑ / ↓',
        result:
          '在光标所在的一条草料内上下换行；文字折行时逐显示行移动，不跳离这一条',
      },
      {
        action: '档案里 Ctrl+↑ / ↓',
        result: '在草料事项行之间切换（到第一条或最后一条时停住）',
      },
      {
        action: '档案里 Alt+↑ / ↓',
        result:
          '在同一层级内上移／下移当前草料（子级随行），只在同级兄弟间交换，不跨层级',
      },
      {
        action: '档案工具栏铃铛 / 图钉',
        result: '设置提醒 / 钉在屏幕上',
      },
      {
        action: '档案右下角手柄 拖拽 / 方向键',
        result:
          '调整纸面大小（Shift 步长更大，双击恢复 360×420）；最小到内容区一行草料，宽度最小 360',
      },
    ],
  },
  {
    title: '钉住的档案',
    actions: [
      {
        action: '钉住档案的透明度按钮',
        result:
          '调整纸面透明度（20%–100%）；点一下纸面才恢复不透明（按住 Ctrl 时除外），拖到 100% 恢复完全不透明',
      },
      {
        action: '鼠标移入并点击 / 移出钉住的档案',
        result:
          '点一下纸面才展开标题与工具栏，鼠标移出后随之收起；工具栏内输入或拖动／缩放时保持显示',
      },
      {
        action: '按住 Ctrl 划过 / 点击钉住的档案',
        result:
          '指针下的纸临时淡到 20%（编辑中的保持不透明）、工具栏不展开，点击穿透到纸下方的窗口；松开 Ctrl 恢复',
      },
    ],
  },
  {
    title: '全局',
    actions: [
      {
        action: 'Esc',
        result: '依次收起确认、指南、设置、搜索、档案、菜单，或退回牧场',
      },
    ],
  },
]
