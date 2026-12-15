import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import {
  ANIMAL_ITEM_TEXT_MAX,
  type ChecklistItem,
} from '@shared/ranch'
import {
  deleteItem,
  eraseItemText,
  formatCopiedRows,
  insertSiblingAfter,
  moveItemWithinLevel,
  newChecklistItem,
  setItemText,
  shiftItemLevel,
  toggleItem,
  type CopiedRow,
  type ItemTextSpan,
} from '../lib/checklist'

export interface ChecklistPaperHandle {
  /** Start editing the last row, where the next task is usually written. */
  focusLast: () => void
}

interface ChecklistPaperProps {
  items: ChecklistItem[]
  onChange: (items: ChecklistItem[]) => void
  /** Optional local feedback for ticking a row (the pasture journal). */
  onToggle?: () => void
}

type CaretTarget = number | 'end'

interface PendingFocus {
  id: string
  caret: CaretTarget
  /** Keep a full selection when the field already has one (row moves). */
  selectionEnd?: number
}

/** A press that drifts farther than this is a text selection, not a click. */
const CLICK_DRAG_TOLERANCE = 4

/**
 * Map a pointer position inside a row's read-only text to a caret offset.
 * Clicking the empty tail of the row falls back to the end of the text.
 */
function caretOffsetFromPoint(
  element: HTMLElement,
  x: number,
  y: number,
): CaretTarget {
  const doc = document as Document & {
    caretPositionFromPoint?: (
      x: number,
      y: number,
    ) => { offsetNode: Node; offset: number } | null
    caretRangeFromPoint?: (x: number, y: number) => Range | null
  }
  const position = doc.caretPositionFromPoint?.(x, y)
  if (position) {
    if (position.offsetNode.nodeType === Node.TEXT_NODE) {
      return element.contains(position.offsetNode) ? position.offset : 'end'
    }
    return 'end'
  }
  const range = doc.caretRangeFromPoint?.(x, y)
  if (range && range.startContainer.nodeType === Node.TEXT_NODE) {
    return element.contains(range.startContainer) ? range.startOffset : 'end'
  }
  return 'end'
}

/**
 * Intersect the document selection with one read-only row's text node.
 * Returns the character range the selection covers inside that node, or
 * null when the node lies wholly outside the selection.
 */
function selectionSpanInNode(
  range: Range,
  node: Text,
): ItemTextSpan | null {
  const length = node.data.length
  if (length === 0 || !range.intersectsNode(node)) return null
  const bounds = document.createRange()
  bounds.selectNodeContents(node)
  let start: number
  if (range.compareBoundaryPoints(Range.START_TO_START, bounds) <= 0) {
    start = 0
  } else if (range.startContainer === node) {
    start = Math.min(range.startOffset, length)
  } else {
    // The selection begins after this text but on an ancestor boundary;
    // none of this row is selected.
    return null
  }
  let end: number
  if (range.compareBoundaryPoints(Range.END_TO_END, bounds) >= 0) {
    end = length
  } else if (range.endContainer === node) {
    end = Math.min(range.endOffset, length)
  } else {
    return null
  }
  return end > start ? { start, end } : null
}

/**
 * The character range a document selection covers inside each read-only row
 * it touches, keyed by item id and in no particular order.
 */
function selectedSpans(
  items: readonly ChecklistItem[],
  textRefs: ReadonlyMap<string, HTMLDivElement>,
  range: Range,
): Map<string, ItemTextSpan> {
  const spans = new Map<string, ItemTextSpan>()
  for (const item of items) {
    const text = textRefs.get(item.id)?.firstChild
    if (!text || text.nodeType !== Node.TEXT_NODE) continue
    const span = selectionSpanInNode(range, text as Text)
    if (span) spans.set(item.id, span)
  }
  return spans
}

/**
 * The rendered checklist on the animal's paper. Rows rest as plain text so a
 * single mouse drag can select (and copy) text across several items; a copied
 * selection that crosses levels gains four spaces of indentation per level so
 * the hierarchy survives pasting. A click on a row swaps it back to an
 * editable field. Rows are edited in place; Tab/Shift+Tab nest and unnest,
 * Alt+↑/↓ reorder a row among its siblings, Ctrl/Cmd+↑/↓ jump between rows,
 * plain ↑/↓ stay inside the row and walk its wrapped lines, Enter adds the
 * next sibling, and an empty row yields to Backspace. There is no markdown
 * source anywhere.
 */
export const ChecklistPaper = forwardRef<
  ChecklistPaperHandle,
  ChecklistPaperProps
>(function ChecklistPaper({ items, onChange, onToggle }, ref) {
  const inputRefs = useRef(new Map<string, HTMLTextAreaElement>())
  // Read-only rows: the elements whose text a cross-item selection covers.
  const rootRef = useRef<HTMLDivElement>(null)
  const textRefs = useRef(new Map<string, HTMLDivElement>())
  // The one row that is currently an editable field. Every other row is
  // plain, selectable text — that is what lets selection span items.
  const [editingId, setEditingId] = useState<string | null>(null)
  const pendingFocusRef = useRef<PendingFocus | null>(null)
  const pressRef = useRef<{
    id: string
    x: number
    y: number
    /** Whether a text selection already existed when the press began. */
    hadSelection: boolean
  } | null>(null)

  const beginEdit = (id: string, caret: CaretTarget = 'end') => {
    const existing = inputRefs.current.get(id)
    if (existing && editingId === id) {
      // Already editing this row (e.g. the title's Enter while the first row
      // is open): move the caret instead of waiting for a render.
      pendingFocusRef.current = null
      const position =
        caret === 'end'
          ? existing.value.length
          : Math.min(caret, existing.value.length)
      existing.focus()
      existing.setSelectionRange(position, position)
      return
    }
    setEditingId(id)
    pendingFocusRef.current = { id, caret }
  }

  useImperativeHandle(
    ref,
    () => ({
      focusLast() {
        const last = items[items.length - 1]
        if (last) beginEdit(last.id)
      },
    }),
    // beginEdit is recreated each render but only touches stable refs and a
    // state setter; the row list and edit target supply the ids it needs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, editingId],
  )

  useLayoutEffect(() => {
    if (items.length === 0) {
      onChange([newChecklistItem()])
      return
    }
    const pending = pendingFocusRef.current
    if (!pending) return
    const input = inputRefs.current.get(pending.id)
    if (!input) return
    pendingFocusRef.current = null
    const position =
      pending.caret === 'end'
        ? input.value.length
        : Math.min(pending.caret, input.value.length)
    const selectionEnd =
      pending.selectionEnd === undefined
        ? position
        : Math.min(pending.selectionEnd, input.value.length)
    input.focus()
    input.setSelectionRange(position, selectionEnd)
  }, [items, editingId, onChange])

  // Deleting a read-only selection that spans several items: the rows hold
  // no focus, so the key lands on <body> and is caught here. Each selected
  // row loses exactly the characters the selection covered; a row left with
  // no text is removed, while partial rows keep their remainder.
  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const onDeleteKey = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return
      if (event.ctrlKey || event.metaKey || event.altKey) return
      if (event.key !== 'Backspace') return
      const target = event.target
      // A field handles its own selection natively.
      if (
        target instanceof HTMLElement &&
        target.closest('textarea, input, [contenteditable="true"]')
      ) {
        return
      }
      const selection = window.getSelection()
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
        return
      }
      const range = selection.getRangeAt(0)
      if (!range.intersectsNode(root)) return
      const spans = selectedSpans(items, textRefs.current, range)
      if (spans.size === 0) return
      event.preventDefault()
      selection.removeAllRanges()
      const next = eraseItemText(items, spans)
      if (next !== items) onChange(next)
    }
    // Capture phase: the key event never bubbles through the paper, so this
    // listener must be on the document rather than the checklist container.
    document.addEventListener('keydown', onDeleteKey, true)
    return () =>
      document.removeEventListener('keydown', onDeleteKey, true)
  }, [items, onChange])

  // Copying a drag-selection that spans rows at different levels: the paper
  // shows nesting only as indented layout, so the native copy would flatten
  // it. Rebuild the text with four spaces per level difference; a selection
  // that stays on one level (or touches a single row) copies natively.
  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const onCopy = (event: globalThis.ClipboardEvent) => {
      if (event.defaultPrevented) return
      const target = event.target
      // A field keeps its own native copy behavior.
      if (
        target instanceof HTMLElement &&
        target.closest('textarea, input, [contenteditable="true"]')
      ) {
        return
      }
      const selection = window.getSelection()
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
        return
      }
      const range = selection.getRangeAt(0)
      // Only take over a selection that lives entirely inside the checklist;
      // one that reaches out (say, into the title) copies natively as a whole.
      if (!root.contains(range.commonAncestorContainer)) return
      const spans = selectedSpans(items, textRefs.current, range)
      const rows: CopiedRow[] = []
      for (const item of items) {
        const span = spans.get(item.id)
        if (!span) continue
        rows.push({
          text: item.text.slice(span.start, span.end),
          level: item.level,
        })
      }
      if (rows.length < 2) return
      if (rows.every((row) => row.level === rows[0].level)) return
      const clipboard = event.clipboardData
      if (!clipboard) return
      event.preventDefault()
      clipboard.setData('text/plain', formatCopiedRows(rows))
    }
    // Copy fires on the focused element (often <body>), so listen on the
    // document and check that the selection belongs to this checklist.
    document.addEventListener('copy', onCopy, true)
    return () => document.removeEventListener('copy', onCopy, true)
  }, [items])

  const handleKeyDown = (
    event: KeyboardEvent<HTMLTextAreaElement>,
    item: ChecklistItem,
  ) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      // Complete / uncomplete only the row the caret is in. Empty draft rows
      // have nothing to complete, so the shortcut stays quiet there.
      event.preventDefault()
      if (item.text.trim() === '') return
      const next = toggleItem(items, item.id)
      if (next === items) return
      onChange(next)
      onToggle?.()
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      // An empty draft row is a prompt, not a task yet: Enter does nothing
      // until something has been written in it.
      if (item.text.trim() === '') return
      const result = insertSiblingAfter(items, item.id)
      if (!result.focusId) return
      beginEdit(result.focusId)
      onChange(result.items)
      return
    }
    if (event.key === 'Tab') {
      const next = shiftItemLevel(items, item.id, event.shiftKey ? -1 : 1)
      if (next === items) {
        // At the outermost level Shift+Tab, or at the max depth Tab, let
        // focus move normally instead of trapping the keyboard.
        return
      }
      event.preventDefault()
      onChange(next)
      return
    }
    if (
      event.altKey &&
      !event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      (event.key === 'ArrowUp' || event.key === 'ArrowDown')
    ) {
      // Alt+↑/↓ reorders the row (and its descendants) among its own
      // siblings. The level never changes, so it cannot cross a parent
      // boundary; with no sibling in that direction it is a quiet no-op.
      // Swallow the keys either way: on macOS Alt+↑/↓ would otherwise jump
      // the caret to the ends of the field while the row stays put.
      event.preventDefault()
      const next = moveItemWithinLevel(
        items,
        item.id,
        event.key === 'ArrowUp' ? -1 : 1,
      )
      if (next === items) return
      // The row is still the one being edited; give its field its caret (or
      // selection) back once the keyed rows have been reordered.
      pendingFocusRef.current = {
        id: item.id,
        caret: event.currentTarget.selectionStart,
        selectionEnd: event.currentTarget.selectionEnd,
      }
      onChange(next)
      return
    }
    if (
      event.shiftKey &&
      (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
    ) {
      // Shift+Left/Right selects part of the current row's text. The field
      // already implements this natively, so leave the event untouched.
      return
    }
    if (
      (event.key === 'ArrowUp' || event.key === 'ArrowDown') &&
      (event.ctrlKey || event.metaKey) &&
      !event.shiftKey &&
      !event.altKey
    ) {
      // Ctrl/Cmd+↑/↓ jumps between items. Plain ↑/↓ are left to the field so
      // the wrapped lines of one item move like any text area.
      event.preventDefault()
      const index = items.findIndex((candidate) => candidate.id === item.id)
      const target =
        items[index + (event.key === 'ArrowUp' ? -1 : 1)]
      if (!target) return
      beginEdit(target.id)
      return
    }
    if (event.key === 'Backspace' && item.text.trim() === '') {
      const result = deleteItem(items, item.id)
      if (result.items === items) return
      event.preventDefault()
      if (result.focusId) beginEdit(result.focusId)
      onChange(result.items)
    }
  }

  const handleToggle = (item: ChecklistItem) => {
    const next = toggleItem(items, item.id)
    if (next === items) return
    onChange(next)
    onToggle?.()
  }

  // Rows are one logical line each. Flatten pasted line breaks instead of
  // letting the textarea grow a second line that the read mode would show.
  const handlePaste = (
    event: ClipboardEvent<HTMLTextAreaElement>,
    item: ChecklistItem,
  ) => {
    const raw = event.clipboardData.getData('text/plain')
    if (!raw) return
    event.preventDefault()
    const flat = raw.replace(/\r\n?|\n/g, ' ')
    const input = event.currentTarget
    if (!document.execCommand('insertText', false, flat)) {
      const start = input.selectionStart
      const end = input.selectionEnd
      const next = (
        input.value.slice(0, start) +
        flat +
        input.value.slice(end)
      ).slice(0, ANIMAL_ITEM_TEXT_MAX)
      onChange(setItemText(items, item.id, next))
    }
  }

  const handleTextPointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
    item: ChecklistItem,
  ) => {
    if (event.button !== 0) return
    pressRef.current = {
      id: item.id,
      x: event.clientX,
      y: event.clientY,
      hadSelection: window.getSelection()?.isCollapsed === false,
    }
  }

  const handleTextPointerUp = (
    event: ReactPointerEvent<HTMLDivElement>,
    item: ChecklistItem,
  ) => {
    const press = pressRef.current
    pressRef.current = null
    if (!press || press.id !== item.id || event.button !== 0) return
    const distance = Math.hypot(
      event.clientX - press.x,
      event.clientY - press.y,
    )
    // A press that moved, or that turned a collapsed caret into a text
    // selection, was the user selecting text. Leave every row as selectable
    // text so one drag can keep spanning items.
    if (distance > CLICK_DRAG_TOLERANCE) return
    if (!press.hadSelection && window.getSelection()?.isCollapsed === false) {
      return
    }
    beginEdit(
      item.id,
      caretOffsetFromPoint(event.currentTarget, event.clientX, event.clientY),
    )
  }

  const rows: ReactNode[] = items.map((item, index) => {
    const empty = item.text.trim() === ''
    const editing = item.id === editingId
    const placeholder =
      index === items.length - 1 ? '写一件要办的事' : '再记一条'
    return (
      <div
        key={item.id}
        className={`checklist-row${item.done ? ' is-done' : ''}`}
        data-level={item.level}
      >
        <button
          type="button"
          className="checklist-box"
          role="checkbox"
          aria-checked={item.done}
          aria-label={item.text || '待办'}
          title={empty ? '先写点内容' : item.done ? '取消勾选' : '勾上'}
          disabled={empty}
          onClick={() => handleToggle(item)}
        />
        {editing ? (
          <textarea
            ref={(element) => {
              if (element) inputRefs.current.set(item.id, element)
              else inputRefs.current.delete(item.id)
            }}
            className="checklist-input"
            value={item.text}
            rows={1}
            placeholder={placeholder}
            maxLength={ANIMAL_ITEM_TEXT_MAX}
            spellCheck={false}
            aria-label={`第 ${index + 1} 条草料`}
            onChange={(event) =>
              onChange(setItemText(items, item.id, event.target.value))
            }
            onBlur={(event) => {
              const trimmed = event.target.value.trim()
              if (trimmed !== event.target.value) {
                onChange(setItemText(items, item.id, trimmed))
              }
              setEditingId((current) =>
                current === item.id ? null : current,
              )
            }}
            onKeyDown={(event) => handleKeyDown(event, item)}
            onPaste={(event) => handlePaste(event, item)}
          />
        ) : (
          <div
            ref={(element) => {
              if (element) textRefs.current.set(item.id, element)
              else textRefs.current.delete(item.id)
            }}
            className="checklist-text"
            data-empty={empty ? 'true' : 'false'}
            data-placeholder={placeholder}
            onPointerDown={(event) => handleTextPointerDown(event, item)}
            onPointerUp={(event) => handleTextPointerUp(event, item)}
          >
            {item.text}
          </div>
        )}
      </div>
    )
  })

  return (
    <div
      ref={rootRef}
      className="journal-checklist"
      role="group"
      aria-label="草料清单"
    >
      {rows}
    </div>
  )
})
