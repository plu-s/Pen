import { Fragment, useMemo, type Key, type ReactNode } from 'react'
import { parseMarkdown, type MarkdownBlock } from '../lib/markdown'

const TRAILING_PUNCT = /[.,;:!?。，；、！？…「」『』"']+$/

/** Tokens: bold, italic, strike, inline code, [text](url), bare url. */
const INLINE_TOKEN =
  /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|~~[^~]+~~|`[^`]+`|\[[^\]]*\]\([^)\s]+\)|https?:\/\/[^\s<>"'（）()【】]+)/g

const SAFE_URL = /^(https?:\/\/|mailto:)/i

function inlineToken(part: string, key: string): ReactNode {
  if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) {
    return <strong key={key}>{part.slice(2, -2)}</strong>
  }
  if (part.length > 4 && part.startsWith('~~') && part.endsWith('~~')) {
    return <del key={key}>{part.slice(2, -2)}</del>
  }
  if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) {
    return <code key={key}>{part.slice(1, -1)}</code>
  }
  if (part.startsWith('[')) {
    const link = /^\[([^\]]*)\]\(([^)\s]+)\)$/.exec(part)
    if (link && SAFE_URL.test(link[2])) {
      return (
        <a key={key} href={link[2]} target="_blank" rel="noopener noreferrer">
          {link[1] || link[2]}
        </a>
      )
    }
    return <span key={key}>{part}</span>
  }
  if (/^https?:\/\//i.test(part)) {
    const url = part.replace(TRAILING_PUNCT, '')
    if (url.length > 8 && SAFE_URL.test(url)) {
      return (
        <Fragment key={key}>
          <a href={url} target="_blank" rel="noopener noreferrer">
            {url}
          </a>
          {part.slice(url.length)}
        </Fragment>
      )
    }
    return part
  }
  if (part.length > 2 && part.startsWith('*') && part.endsWith('*')) {
    return <em key={key}>{part.slice(1, -1)}</em>
  }
  return part
}

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  if (!text) return []
  const parts = text.split(INLINE_TOKEN).filter(Boolean)
  return parts.map((part, index) => inlineToken(part, `${keyPrefix}-${index}`))
}

function renderMultiline(text: string, keyPrefix: string): ReactNode[] {
  const segments = text.split('\n')
  const nodes: ReactNode[] = []
  segments.forEach((segment, index) => {
    if (index > 0) nodes.push(<br key={`${keyPrefix}-br-${index}`} />)
    nodes.push(...renderInline(segment, `${keyPrefix}-l${index}`))
  })
  return nodes
}

type ListBlock = Extract<MarkdownBlock, { kind: 'list' }>

function renderListBlock(
  block: ListBlock,
  key: Key,
  onToggleTask?: (taskIndex: number) => void,
): ReactNode {
  const items = block.items.map((item, index) => {
    const itemKey = `${key}-${index}`
    if (item.task) {
      return (
        <li
          key={itemKey}
          className={`md-task${item.checked ? ' is-checked' : ''}`}
        >
          <button
            type="button"
            className="md-check"
            role="checkbox"
            aria-checked={item.checked}
            aria-label={item.text || '待办'}
            title={item.checked ? '取消勾选' : '勾选'}
            onClick={() => {
              if (item.taskIndex !== null) onToggleTask?.(item.taskIndex)
            }}
          />
          <span className="md-item-text">
            {renderInline(item.text, `t${itemKey}`)}
          </span>
        </li>
      )
    }
    return (
      <li key={itemKey} className="md-item">
        {block.hasTasks ? (
          <span className="md-bullet" aria-hidden="true" />
        ) : null}
        <span className="md-item-text">
          {renderInline(item.text, `n${itemKey}`)}
        </span>
      </li>
    )
  })
  const Tag = block.ordered ? 'ol' : 'ul'
  return (
    <Tag
      key={key}
      className={`md-list${block.hasTasks ? ' is-task-list' : ''}`}
      start={block.ordered && block.start !== 1 ? block.start : undefined}
    >
      {items}
    </Tag>
  )
}

function renderBlock(
  block: MarkdownBlock,
  key: Key,
  onToggleTask?: (taskIndex: number) => void,
): ReactNode {
  switch (block.kind) {
    case 'heading': {
      const depth = Math.min(block.level, 3)
      const Tag = (depth === 1 ? 'h4' : depth === 2 ? 'h5' : 'h6') as
        | 'h4'
        | 'h5'
        | 'h6'
      return (
        <Tag key={key} className={`md-heading md-h${depth}`}>
          {renderInline(block.text, `h${key}`)}
        </Tag>
      )
    }
    case 'paragraph':
      return (
        <p key={key} className="md-para">
          {renderMultiline(block.text, `p${key}`)}
        </p>
      )
    case 'quote':
      return (
        <blockquote key={key} className="md-quote">
          {renderMultiline(block.text, `q${key}`)}
        </blockquote>
      )
    case 'code':
      return (
        <pre key={key} className="md-code">
          <code>{block.text}</code>
        </pre>
      )
    case 'rule':
      return <hr key={key} className="md-rule" />
    case 'list':
      return renderListBlock(block, key, onToggleTask)
  }
}

interface MarkdownViewProps {
  source: string
  /** Toggle the given task item (document-order index) in the source. */
  onToggleTask?: (taskIndex: number) => void
}

export function MarkdownView({ source, onToggleTask }: MarkdownViewProps) {
  const blocks = useMemo(() => parseMarkdown(source), [source])

  if (blocks.length === 0) {
    return <p className="md-empty">还没有草料</p>
  }

  return (
    <div className="md-view">
      {blocks.map((block, index) =>
        renderBlock(block, index, onToggleTask),
      )}
    </div>
  )
}
