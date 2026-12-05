import {
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import {
  ANIMAL_ITEM_TEXT_MAX,
  type ChecklistItem,
} from '@shared/ranch'
import {
  appendItem,
  deleteItem,
  insertSiblingAfter,
  newChecklistItem,
  setItemText,
  shiftItemLevel,
  toggleItem,
} from '../lib/checklist'

interface ChecklistPaperProps {
  items: ChecklistItem[]
  onChange: (items: ChecklistItem[]) => void
  /** Optional local feedback for ticking a row (the pasture journal). */
  onToggle?: () => void
}

/**
 * The rendered checklist on the animal's paper. Rows are edited in place;
 * Tab/Shift+Tab nest and unnest, Enter adds the next sibling, and an empty
 * row yields to Backspace. There is no markdown source anywhere.
 */
export function ChecklistPaper({
  items,
  onChange,
  onToggle,
}: ChecklistPaperProps) {
  const inputRefs = useRef(new Map<string, HTMLInputElement>())
  const pendingFocusRef = useRef<string | null>(null)

  useLayoutEffect(() => {
    if (items.length === 0) {
      onChange([newChecklistItem()])
      return
    }
    const id = pendingFocusRef.current
    if (!id) return
    const input = inputRefs.current.get(id)
    if (!input) return
    pendingFocusRef.current = null
    input.focus()
    input.setSelectionRange(input.value.length, input.value.length)
  }, [items, onChange])

  const requestFocus = (id: string | null) => {
    if (!id) return
    pendingFocusRef.current = id
    const input = inputRefs.current.get(id)
    if (!input) return
    pendingFocusRef.current = null
    input.focus()
    input.setSelectionRange(input.value.length, input.value.length)
  }

  const handleKeyDown = (
    event: KeyboardEvent<HTMLInputElement>,
    item: ChecklistItem,
  ) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') {
      event.preventDefault()
      // An empty draft row is a prompt, not a task yet: Enter does nothing
      // until something has been written in it.
      if (item.text.trim() === '') return
      const result = insertSiblingAfter(items, item.id)
      if (!result.focusId) return
      requestFocus(result.focusId)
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
      event.shiftKey &&
      (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
    ) {
      // Shift+Left/Right selects part of the current row's text. The input
      // already implements this natively, so leave the event untouched.
      return
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      // Plain arrows move the selection between rows; Shift+Arrow keeps its
      // usual text-selection meaning inside the current row.
      if (
        event.shiftKey ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      ) {
        return
      }
      const index = items.findIndex((candidate) => candidate.id === item.id)
      const target =
        items[index + (event.key === 'ArrowUp' ? -1 : 1)]
      if (!target) return
      const input = inputRefs.current.get(target.id)
      if (!input) return
      event.preventDefault()
      input.focus()
      input.setSelectionRange(input.value.length, input.value.length)
      return
    }
    if (event.key === 'Backspace' && item.text.trim() === '') {
      const result = deleteItem(items, item.id)
      if (result.items === items) return
      event.preventDefault()
      requestFocus(result.focusId)
      onChange(result.items)
    }
  }

  const handleToggle = (item: ChecklistItem) => {
    const next = toggleItem(items, item.id)
    if (next === items) return
    onChange(next)
    onToggle?.()
  }

  const handleAdd = () => {
    const result = appendItem(items)
    if (!result.focusId) return
    requestFocus(result.focusId)
    onChange(result.items)
  }

  const rows: ReactNode[] = items.map((item, index) => {
    const empty = item.text.trim() === ''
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
        <input
          ref={(element) => {
            if (element) inputRefs.current.set(item.id, element)
            else inputRefs.current.delete(item.id)
          }}
          className="checklist-input"
          value={item.text}
          placeholder={
            index === items.length - 1
              ? '写一件要办的事，回车继续'
              : '再记一条'
          }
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
          }}
          onKeyDown={(event) => handleKeyDown(event, item)}
        />
      </div>
    )
  })

  return (
    <div className="journal-checklist" role="group" aria-label="草料清单">
      {rows}
      <button type="button" className="checklist-add" onClick={handleAdd}>
        ＋ 加一条
      </button>
    </div>
  )
}
