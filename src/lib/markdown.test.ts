import { describe, expect, it } from 'vitest'
import {
  parseMarkdown,
  toggleTaskAt,
  type MarkdownBlock,
} from './markdown'

function kinds(blocks: MarkdownBlock[]): string[] {
  return blocks.map((block) => block.kind)
}

describe('parseMarkdown', () => {
  it('parses headings with their level', () => {
    const blocks = parseMarkdown('# 一\n### 三')
    expect(kinds(blocks)).toEqual(['heading', 'heading'])
    expect(blocks).toEqual([
      { kind: 'heading', level: 1, text: '一' },
      { kind: 'heading', level: 3, text: '三' },
    ])
  })

  it('parses horizontal rules', () => {
    for (const marker of ['---', '***', '___']) {
      expect(kinds(parseMarkdown(marker))).toEqual(['rule'])
    }
  })

  it('collects fenced code and strips the fence lines', () => {
    const blocks = parseMarkdown('before\n\n```js\nconst a = 1\n- [ ] not a task\n```\nafter')
    expect(kinds(blocks)).toEqual(['paragraph', 'code', 'paragraph'])
    const code = blocks[1] as Extract<MarkdownBlock, { kind: 'code' }>
    expect(code.text).toBe('const a = 1\n- [ ] not a task')
  })

  it('joins consecutive quote lines and strips the markers', () => {
    const blocks = parseMarkdown('> 甲\n> 乙\n\n正文')
    expect(kinds(blocks)).toEqual(['quote', 'paragraph'])
    const quote = blocks[0] as Extract<MarkdownBlock, { kind: 'quote' }>
    expect(quote.text).toBe('甲\n乙')
  })

  it('parses bullet and ordered lists with their start number', () => {
    const bullet = parseMarkdown('- 甲\n* 乙')[0] as Extract<
      MarkdownBlock,
      { kind: 'list' }
    >
    expect(bullet.ordered).toBe(false)
    expect(bullet.items.map((item) => item.text)).toEqual(['甲', '乙'])

    const ordered = parseMarkdown('3. 丙\n4. 丁')[0] as Extract<
      MarkdownBlock,
      { kind: 'list' }
    >
    expect(ordered.ordered).toBe(true)
    expect(ordered.start).toBe(3)
    expect(ordered.items.map((item) => item.text)).toEqual(['丙', '丁'])
  })

  it('breaks a list when the marker style switches', () => {
    const blocks = parseMarkdown('- 甲\n1. 乙')
    expect(kinds(blocks)).toEqual(['list', 'list'])
  })

  it('indexes task items in document order across lists', () => {
    const blocks = parseMarkdown(
      '- [ ] 甲\n- [x] 乙\n\n中间一段\n\n1. [ ] 丙',
    )
    const first = blocks[0] as Extract<MarkdownBlock, { kind: 'list' }>
    const second = blocks[2] as Extract<MarkdownBlock, { kind: 'list' }>
    expect(first.items.map((item) => item.taskIndex)).toEqual([0, 1])
    expect(first.items[0].checked).toBe(false)
    expect(first.items[1].checked).toBe(true)
    expect(second.items[0].taskIndex).toBe(2)
  })

  it('joins consecutive non-blank lines into one paragraph', () => {
    const blocks = parseMarkdown('第一行\n第二行\n\n下一段')
    expect(kinds(blocks)).toEqual(['paragraph', 'paragraph'])
    expect(blocks[0]).toEqual({ kind: 'paragraph', text: '第一行\n第二行' })
  })

  it('returns no blocks for empty input', () => {
    expect(parseMarkdown('')).toEqual([])
    expect(parseMarkdown('\n\n')).toEqual([])
  })
})

describe('toggleTaskAt', () => {
  it('flips only the requested task, leaving every other byte intact', () => {
    const source = '  - [ ] 甲\n- [x] 乙'
    expect(toggleTaskAt(source, 0)).toBe('  - [x] 甲\n- [x] 乙')
    expect(toggleTaskAt(source, 1)).toBe('  - [ ] 甲\n- [ ] 乙')
  })

  it('skips task markers inside fenced code and quotes', () => {
    const source = '```\n- [ ] fenced\n```\n> [ ] quoted\n- [ ] real'
    expect(toggleTaskAt(source, 0)).toBe(
      '```\n- [ ] fenced\n```\n> [ ] quoted\n- [x] real',
    )
  })

  it('returns the source unchanged for an out-of-range index', () => {
    const source = '- [ ] 甲'
    expect(toggleTaskAt(source, 1)).toBe(source)
    expect(toggleTaskAt('', 0)).toBe('')
  })

  it('toggles ordered-list tasks too', () => {
    expect(toggleTaskAt('1. [x] 甲', 0)).toBe('1. [ ] 甲')
  })

  it('round-trips with the parser: toggling flips the parsed checkbox', () => {
    const source = '- [ ] 甲\n- [x] 乙'
    const flipped = toggleTaskAt(source, 1)
    const blocks = parseMarkdown(flipped)[0] as Extract<
      MarkdownBlock,
      { kind: 'list' }
    >
    expect(blocks.items[1].checked).toBe(false)
    expect(blocks.items[0].checked).toBe(false)
  })
})
