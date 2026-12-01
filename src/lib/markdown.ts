// Minimal Markdown for journal notes: headings, emphasis, inline code,
// links, lists, task items, quotes, rules and fenced code. Blocks parse
// to a plain document model that MarkdownView renders as React nodes —
// nothing here ever produces HTML strings.

export interface MarkdownListItem {
  text: string
  task: boolean
  checked: boolean
  /** Document-order index among all task items; drives toggling. */
  taskIndex: number | null
}

export type MarkdownBlock =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'quote'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'rule' }
  | {
      kind: 'list'
      ordered: boolean
      start: number
      hasTasks: boolean
      items: MarkdownListItem[]
    }

const HEADING = /^(#{1,6})\s+(.*)$/
const RULE = /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/
const FENCE = /^```\s*\S*\s*$/
const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/
const TASK_ITEM = /^\[([ xX])\]\s*(.*)$/

function isOrderedMarker(marker: string): boolean {
  const code = marker.charCodeAt(0)
  return code >= 48 && code <= 57
}

export function parseMarkdown(source: string): MarkdownBlock[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  const blocks: MarkdownBlock[] = []
  let taskCounter = 0
  let index = 0

  while (index < lines.length) {
    const line = lines[index]

    if (line.trim() === '') {
      index += 1
      continue
    }

    if (FENCE.test(line)) {
      index += 1
      const codeLines: string[] = []
      while (index < lines.length && !FENCE.test(lines[index])) {
        codeLines.push(lines[index])
        index += 1
      }
      if (index < lines.length) index += 1
      blocks.push({ kind: 'code', text: codeLines.join('\n') })
      continue
    }

    const heading = line.match(HEADING)
    if (heading) {
      blocks.push({
        kind: 'heading',
        level: heading[1].length,
        text: heading[2].trim(),
      })
      index += 1
      continue
    }

    if (RULE.test(line)) {
      blocks.push({ kind: 'rule' })
      index += 1
      continue
    }

    if (line.startsWith('>')) {
      const quoteLines: string[] = []
      while (index < lines.length && lines[index].startsWith('>')) {
        quoteLines.push(lines[index].replace(/^>\s?/, ''))
        index += 1
      }
      blocks.push({ kind: 'quote', text: quoteLines.join('\n') })
      continue
    }

    const item = line.match(LIST_ITEM)
    if (item) {
      const ordered = isOrderedMarker(item[2])
      const start = ordered ? Number.parseInt(item[2], 10) : 1
      const items: MarkdownListItem[] = []
      let hasTasks = false
      while (index < lines.length) {
        const current = lines[index]
        const match = current.match(LIST_ITEM)
        if (!match || isOrderedMarker(match[2]) !== ordered) break
        let text = match[3].replace(/\s+$/, '')
        let task = false
        let checked = false
        let taskIndex: number | null = null
        const taskMatch = text.match(TASK_ITEM)
        if (taskMatch) {
          task = true
          checked = taskMatch[1] !== ' '
          taskIndex = taskCounter
          taskCounter += 1
          hasTasks = true
          text = taskMatch[2]
        }
        items.push({ text, task, checked, taskIndex })
        index += 1
      }
      blocks.push({ kind: 'list', ordered, start, hasTasks, items })
      continue
    }

    const paragraphLines: string[] = []
    while (index < lines.length) {
      const current = lines[index]
      if (
        current.trim() === '' ||
        current.startsWith('>') ||
        FENCE.test(current) ||
        HEADING.test(current) ||
        RULE.test(current) ||
        LIST_ITEM.test(current)
      ) {
        break
      }
      paragraphLines.push(current)
      index += 1
    }
    blocks.push({ kind: 'paragraph', text: paragraphLines.join('\n') })
  }

  return blocks
}

/**
 * Flip the taskIndex'th `[ ]`/`[x]` marker in the source, leaving every
 * other byte untouched. Walks lines the same way the parser does — task
 * markers inside fenced code or quotes are never touched.
 */
export function toggleTaskAt(source: string, taskIndex: number): string {
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  let seen = 0
  let inFence = false
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex]
    if (FENCE.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const match = line.match(LIST_ITEM)
    if (!match) continue
    const taskMatch = match[3].match(TASK_ITEM)
    if (!taskMatch) continue
    if (seen === taskIndex) {
      const contentStart = line.length - match[3].length
      const head = line.slice(0, contentStart)
      const flipped = taskMatch[1] === ' ' ? '[x]' : '[ ]'
      lines[lineIndex] = `${head}${flipped} ${taskMatch[2]}`
      return lines.join('\n')
    }
    seen += 1
  }
  return source
}
