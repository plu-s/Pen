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

/** Insert a same-level row after the item's whole subtree. */
export function insertSiblingAfter(
  items: ChecklistItem[],
  id: string,
): { items: ChecklistItem[]; focusId: string | null } {
  const index = items.findIndex((item) => item.id === id)
  if (index < 0 || items.length >= ANIMAL_ITEMS_MAX) {
    return { items, focusId: null }
  }
  const item = items[index]
  let insertAt = index + 1
  while (insertAt < items.length && items[insertAt].level > item.level) {
    insertAt += 1
  }
  const sibling = newChecklistItem(item.level)
  return {
    items: [
      ...items.slice(0, insertAt),
      sibling,
      ...items.slice(insertAt),
    ],
    focusId: sibling.id,
  }
}

/** Append a new top-level row (the mouse "add" affordance). */
export function appendItem(items: ChecklistItem[]): {
  items: ChecklistItem[]
  focusId: string | null
} {
  if (items.length >= ANIMAL_ITEMS_MAX) {
    return { items, focusId: null }
  }
  const item = newChecklistItem(0)
  return { items: [...items, item], focusId: item.id }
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
  items.forEach((candidate, candidateIndex) => {
    if (candidateIndex === index) return
    if (
      candidateIndex > index &&
      candidate.level > item.level
    ) {
      next.push({
        ...candidate,
        level: clamp(candidate.level - 1, 0, CHECKLIST_MAX_LEVEL),
      })
      return
    }
    next.push(candidate)
  })

  if (next.length === 0) {
    const replacement = newChecklistItem(0)
    return { items: [replacement], focusId: replacement.id }
  }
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
  if (effective > 0) {
    if (index === 0) return items
    if (target > items[index - 1].level + 1) return items
    // Descendants must still fit under the maximum level.
    for (let cursor = index + 1; cursor < items.length; cursor += 1) {
      const candidate = items[cursor]
      if (candidate.level <= item.level) break
      if (candidate.level + effective > CHECKLIST_MAX_LEVEL) return items
    }
  }

  return items.map((candidate, candidateIndex) => {
    if (candidateIndex === index) {
      return { ...candidate, level: target }
    }
    if (candidateIndex > index && candidate.level > item.level) {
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
