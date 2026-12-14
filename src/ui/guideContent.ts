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

export interface HelpFact {
  name: string
  text: string
}

export const HELP_FACTS: HelpFact[] = [
  {
    name: '牛马圈',
    text: '一个项目或清单。双击圈内空地、围栏或圈牌进入；圈牌菜单可以改名、扩圈或拆圈。',
  },
  {
    name: '牛马',
    text: '一条待办。草料清单勾得越多，牛马越大；全部勾完就会吃饱趴下。',
  },
  {
    name: '纸签',
    text: '进圈后挂在左侧的清单，按暴躁程度和吃饱状态排序；单击任一行打开档案。',
  },
  {
    name: '牧场主',
    text: '单击他打开小菜单：找牛马（Ctrl+F）与新建牛马圈。',
  },
  {
    name: '提醒',
    text: '档案工具栏的铃铛设置到点提醒；到点后牛马出现在鼠标所在屏幕上，不抢前台。',
  },
  {
    name: '放养',
    text: '按住牛马拖出应用窗口，它就在桌面上散步；拖回屏幕最外侧边缘即可收回。',
  },
  {
    name: '改圈',
    text: '把一头牛马拖到另一个牛马圈，松开就改归那个圈；拖到圈外的牧场空地松手，会先确认再把它赶走。',
  },
  {
    name: '钉住',
    text: '档案工具栏的图钉把纸钉在屏幕上，可以继续编辑；再点一次取消。图钉右边的透明度按钮能把纸调淡，鼠标移到纸面上时自动恢复不透明，滑杆拖到 100% 即完全不透明。鼠标离开纸面后，标题与工具栏会随纸的上边缘一起收起（边缘保留正常的边框、圆角与缝线，上方区域透明可点穿），清单位置不变，移回再出现。',
  },
  {
    name: '穿透',
    text: '按住 Ctrl 时，钉住的纸让出鼠标：指针下的纸临时淡到 20%，纸面不展开工具栏，点击会直接落到纸下方的窗口；正在编辑的纸保持不透明，松开 Ctrl 恢复悬停与点击。拖动、缩放或拖拽牛马期间不会触发。',
  },
  {
    name: '屏幕',
    text: '放养与提醒的牛马留在各自的显示器，不会自行跨屏；双击牛马打开的屏幕档案也出现在它所在的那块屏幕。',
  },
]

export interface HelpAction {
  action: string
  result: string
}

export const HELP_ACTIONS: HelpAction[] = [
  {
    action: '双击圈内空地 / 围栏 / 圈牌',
    result: '进入牛马圈',
  },
  {
    action: '双击牛马',
    result: '进入它所在的圈并打开档案',
  },
  {
    action: '进圈后 Tab / Shift+Tab',
    result: '按牧场从上到下、从左到右的顺序切换上一个／下一个牛马圈（首尾循环）',
  },
  {
    action: '单击牛马',
    result: '选定并停下歇 5 秒；Esc 取消',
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
  {
    action: '长按牛马',
    result: '设置暴躁值：按得越久越暴躁',
  },
  {
    action: '档案里 Ctrl+Enter',
    result: '勾上／取消光标所在的一条草料',
  },
  {
    action: '档案里 Alt+↑ / ↓',
    result:
      '在同一层级内上移／下移当前草料（子级随行），只在同级兄弟间交换，不跨层级',
  },
  {
    action: '档案右下角手柄 拖拽 / 方向键',
    result:
      '调整纸面大小（Shift 步长更大，双击恢复 360×420）；最小到内容区一行草料，宽度最小 360',
  },
  {
    action: '档案工具栏铃铛 / 图钉',
    result: '设置提醒 / 钉在屏幕上',
  },
  {
    action: '钉住档案的透明度按钮',
    result:
      '调整纸面透明度（20%–100%）；悬停自动不透明（按住 Ctrl 时除外），拖到 100% 恢复完全不透明',
  },
  {
    action: '按住 Ctrl 划过 / 点击钉住的档案',
    result:
      '指针下的纸临时淡到 20%（编辑中的保持不透明）、工具栏不展开，点击穿透到纸下方的窗口；松开 Ctrl 恢复',
  },
  {
    action: '鼠标移出 / 移入钉住的档案',
    result: '标题与工具栏随纸上边缘收起 / 重新展开；工具栏内输入或拖动／缩放时保持显示',
  },
  {
    action: '牧场上拖拽 / 滚轮',
    result: '平移 / 缩放视野',
  },
  {
    action: 'Ctrl+F',
    result: '找牛马：搜索名字与草料',
  },
  {
    action: 'F',
    result: '回到整片牧场全景',
  },
  {
    action: 'Esc',
    result: '依次收起确认、指南、设置、搜索、档案、菜单，或退回牧场',
  },
]

export const HELP_TIPS: string[] = [
  '编辑会随时自动保存，窗口关闭前也会再存一次。',
  '草料清单最多三级：Enter 新增同级，Tab 缩进，Shift+Tab 取消缩进，Alt+↑/↓ 在同级内调整顺序（子级随行，不跨层级）。',
  '拖选多条草料复制时，若选区跨了层级，深出去的每一级会缩进 4 个空格，粘贴到别处仍能看出父子关系。',
  '提醒需要应用保持运行；应用关闭期间到点的提醒会在下次打开时补放。',
  '钉住的档案可以调低透明度（最低 20%）：鼠标移到纸面上会恢复不透明（按住 Ctrl 时除外），指针移到滑杆上即可预览，拖到 100% 即恢复完全不透明。',
  '钉住的档案在鼠标离开后，标题与工具栏会随纸的上边缘一起收起（边缘保留正常边框与缝线，上方区域透明可点穿），清单位置与大小不变；移回纸面或继续在工具栏里输入时恢复。',
  '按住 Ctrl 时，钉住的档案让出鼠标：指针下的纸临时淡到 20%（编辑中的保持不透明），点击会落到纸下方的窗口；松开 Ctrl 恢复悬停与点击。',
  '放养与屏幕位置不会被保存，重启后牛马都回到圈里。',
]
