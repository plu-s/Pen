import {
  ANIMAL_ITEMS_MAX,
  ANIMAL_ITEM_TEXT_MAX,
  CHECKLIST_MAX_LEVEL,
  type ChecklistItem,
} from '@shared/ranch'
import { clamp, uid } from './random'

/**
 * Pure operations on the animal's flat checklist. The list is stored flat
 * with a `level` per row (0..2); the operations below keep the hierarchy
 * well-formed and never mutate the input array.
 */

export function newChecklistItem(level = 0): ChecklistItem {
  return {
    id: uid(),
    text: '',
    done: false,
    level: clamp(Math.trunc(level), 0, CHECKLIST_MAX_LEVEL),
  }
}

export function setItemText(
  items: ChecklistItem[],
  id: string,
  text: string,
): ChecklistItem[] {
  const nextText = text.slice(0, ANIMAL_ITEM_TEXT_MAX)
  let changed = false
  const next = items.map((item) => {
    if (item.id !== id) return item
    if (item.text === nextText) return item
    changed = true
    return {
      ...item,
      text: nextText,
      // An empty row is a draft, not a checked task.
      done: nextText.trim() === '' ? false : item.done,
    }
  })
  return changed ? next : items
}

/** Character range `[start, end)` inside one row's text. */
export interface ItemTextSpan {
  start: number
  end: number
}

/** Spaces shown per nesting level when a copied selection crosses levels. */
const COPY_LEVEL_SPACES = 4

/** One row's selected text and its level, as read for a copy. */
export interface CopiedRow {
  text: string
  level: number
}

/**
 * Build the plain-text payload for a copy that spans several checklist rows.
 *
 * Rows on a single level copy exactly as they read. Once the selection
 * crosses levels, every deeper row is pushed right four spaces per level
 * (relative to the shallowest selected row), so pasting into any plain-text
 * destination keeps the parent/child shape the paper shows by layout.
 */
export function formatCopiedRows(
  rows: readonly CopiedRow[],
  lineBreak = '\n',
): string {
  if (rows.length === 0) return ''
  const shallowest = Math.min(...rows.map((row) => row.level))
  const crossed = rows.some((row) => row.level !== rows[0].level)
  return rows
    .map((row) => {
      if (!crossed) return row.text
      const depth = Math.max(0, row.level - shallowest)
      return ' '.repeat(depth * COPY_LEVEL_SPACES) + row.text
    })
    .join(lineBreak)
}

/**
 * Erase characters from one or more rows at once. This backs deleting a text
 * selection that spans several checklist items: rows only touched at an edge
 * keep whatever lay outside the selection, while a row the erase emptied is
 * removed outright — a task with no text left is no longer a task. Removing
 * a row promotes its descendants, exactly like Backspace on an empty row, and
 * the last remaining row stays behind as the empty draft row.
 */
export function eraseItemText(
  items: ChecklistItem[],
  spans: ReadonlyMap<string, ItemTextSpan>,
): ChecklistItem[] {
  if (spans.size === 0) return items
  let changed = false
  const emptied: string[] = []
  let next = items.map((item) => {
    const span = spans.get(item.id)
    if (!span) return item
    const start = clamp(
      Math.min(span.start, span.end),
      0,
      item.text.length,
    )
    const end = clamp(Math.max(span.start, span.end), 0, item.text.length)
    if (end <= start) return item
    const text = item.text.slice(0, start) + item.text.slice(end)
    if (text === item.text) return item
    changed = true
    if (text.trim() === '') emptied.push(item.id)
    return {
      ...item,
      text,
      // An emptied row is a draft again, never a checked task.
      done: text.trim() === '' ? false : item.done,
    }
  })
  if (!changed) return items
  // Rows the selection emptied leave the list rather than becoming blank
  // lines. Sequential removals also cover a parent and child emptied
  // together: each one promotes whatever still has text beneath it.
  for (const id of emptied) {
    next = deleteItem(next, id).items
  }
  return next
}

export function toggleItem(
  items: ChecklistItem[],
  id: string,
): ChecklistItem[] {
  let changed = false
  const next = items.map((item) => {
    if (item.id !== id || item.text.trim() === '') return item
    changed = true
    return { ...item, done: !item.done }
  })
  return changed ? next : items
}

/**
 * Index just past one row's subtree: the row itself plus the contiguous run
 * of deeper rows after it. Once a row of the same-or-shallower level
 * appears, the subtree is over and everything after it belongs to another
 * family — operations on this row must never touch those rows.
 */
function subtreeEnd(items: ChecklistItem[], index: number): number {
  const level = items[index].level
  let end = index + 1
  while (end < items.length && items[end].level > level) end += 1
  return end
}

/** Insert a same-level row after the item's whole subtree. */
export function insertSiblingAfter(
  items: ChecklistItem[],
  id: string,
): { items: ChecklistItem[]; focusId: string | null } {
  const index = items.findIndex((item) => item.id === id)
  if (index < 0 || items.length >= ANIMAL_ITEMS_MAX) {
    return { items, focusId: null }
  }
  const insertAt = subtreeEnd(items, index)
  const sibling = newChecklistItem(items[index].level)
  return {
    items: [
      ...items.slice(0, insertAt),
      sibling,
      ...items.slice(insertAt),
    ],
    focusId: sibling.id,
  }
}

/**
 * Delete an empty row and promote its descendants one level, so typed text
 * is never discarded by a stray Backspace. A non-empty row is left alone.
 */
export function deleteItem(
  items: ChecklistItem[],
  id: string,
): { items: ChecklistItem[]; focusId: string | null } {
  const index = items.findIndex((item) => item.id === id)
  if (index < 0) return { items, focusId: null }
  const item = items[index]
  if (item.text.trim() !== '') return { items, focusId: null }
  if (items.length === 1) return { items, focusId: null }

  const next: ChecklistItem[] = []
  const end = subtreeEnd(items, index)
  items.forEach((candidate, candidateIndex) => {
    if (candidateIndex === index) return
    if (candidateIndex > index && candidateIndex < end) {
      next.push({
        ...candidate,
        level: clamp(candidate.level - 1, 0, CHECKLIST_MAX_LEVEL),
      })
      return
    }
    next.push(candidate)
  })
  const focusId = next[Math.max(0, index - 1)].id
  return { items: next, focusId }
}

/**
 * Move the row (and its descendants) one level deeper or shallower.
 *
 * Indenting is only allowed when there is a previous row that can parent it,
 * and when no descendant would be pushed beyond the third level. The caller
 * can treat an unchanged array as "not possible" and let Tab move focus.
 */
export function shiftItemLevel(
  items: ChecklistItem[],
  id: string,
  delta: number,
): ChecklistItem[] {
  const index = items.findIndex((item) => item.id === id)
  if (index < 0 || delta === 0) return items
  const item = items[index]
  const target = clamp(
    item.level + Math.sign(delta),
    0,
    CHECKLIST_MAX_LEVEL,
  )
  const effective = target - item.level
  if (effective === 0) return items
  const end = subtreeEnd(items, index)
  if (effective > 0) {
    if (index === 0) return items
    if (target > items[index - 1].level + 1) return items
    // Descendants must still fit under the maximum level.
    for (let cursor = index + 1; cursor < end; cursor += 1) {
      if (items[cursor].level + effective > CHECKLIST_MAX_LEVEL) {
        return items
      }
    }
  }

  return items.map((candidate, candidateIndex) => {
    if (candidateIndex === index) {
      return { ...candidate, level: target }
    }
    if (candidateIndex > index && candidateIndex < end) {
      return {
        ...candidate,
        level: clamp(
          candidate.level + effective,
          0,
          CHECKLIST_MAX_LEVEL,
        ),
      }
    }
    return candidate
  })
}

/**
 * Move a row (together with its whole subtree) one position among its own
 * siblings, i.e. the Alt+↑/↓ reorder.
 *
 * This is a pure reorder: no row's level changes and descendants travel with
 * their parent, so the hierarchy stays well-formed. A row can only trade
 * places with the neighbour at the same level. Reaching a shallower row (a
 * parent boundary) or the end of the list means there is no sibling in that
 * direction, and the same array is returned — the caller can treat that as
 * "not possible".
 */
export function moveItemWithinLevel(
  items: ChecklistItem[],
  id: string,
  delta: number,
): ChecklistItem[] {
  const index = items.findIndex((item) => item.id === id)
  if (index < 0 || delta === 0) return items
  const direction = Math.sign(delta)
  const level = items[index].level
  const end = subtreeEnd(items, index)

  if (direction < 0) {
    // The previous sibling is the nearest earlier row at this level; rows in
    // between are deeper and belong to that sibling. A shallower row instead
    // means this row is a first child, so it has nothing to swap with.
    let sibling = index - 1
    while (sibling >= 0 && items[sibling].level > level) sibling -= 1
    if (sibling < 0 || items[sibling].level !== level) return items
    // The sibling's subtree always runs through to this row, so the two
    // blocks are [sibling, index) and [index, end).
    return [
      ...items.slice(0, sibling),
      ...items.slice(index, end),
      ...items.slice(sibling, index),
      ...items.slice(end),
    ]
  }

  // Past this subtree the next row is either a same-level sibling or a
  // shallower parent boundary; the latter means this row is a last child.
  if (end >= items.length || items[end].level !== level) return items
  const nextEnd = subtreeEnd(items, end)
  return [
    ...items.slice(0, index),
    ...items.slice(end, nextEnd),
    ...items.slice(index, end),
    ...items.slice(nextEnd),
  ]
}
