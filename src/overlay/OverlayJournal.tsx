import {
  useEffect,
  useRef,
  useState,
} from 'react'
import { ANIMAL_TITLE_MAX } from '@shared/ranch'
import type { AnimalArchive, AnimalArchivePatch } from '@shared/protocol'
import { formatWhen } from '../lib/time'
import { useJournalReminder } from '../ui/useJournalReminder'
import {
  ChecklistPaper,
  type ChecklistPaperHandle,
} from '../ui/ChecklistPaper'

interface OverlayJournalProps {
  animalId: string
  onClose: () => void
}

/**
 * The animal's paper, opened directly on the screen stage instead of inside
 * the pasture window. It is a full editor backed by the pasture renderer
 * over IPC; closing it never removes the beast.
 */
export function OverlayJournal({ animalId, onClose }: OverlayJournalProps) {
  const [archive, setArchive] = useState<AnimalArchive | null>(null)
  const [missing, setMissing] = useState(false)

  const titleRef = useRef<HTMLInputElement>(null)
  const checklistRef = useRef<ChecklistPaperHandle>(null)
  const focusedOnceRef = useRef(false)
  /**
   * Ordering guard against the full-state echo. Every edit carries a rising
   * sequence number and the echo reports how many have been applied; an echo
   * that predate our newest edit would roll the controlled inputs back
   * mid-typing, so it is dropped — the echo for the newest edit follows.
   */
  const lastEditSeqRef = useRef(0)
  const lastEditAtRef = useRef(0)

  useEffect(() => {
    const api = window.penOverlay
    if (!api) return
    lastEditSeqRef.current = 0
    lastEditAtRef.current = 0
    const unsubscribe = api.onArchiveState((state) => {
      if (state.animalId !== animalId) return
      if (state.archive) {
        const stale =
          state.ackedSeq < lastEditSeqRef.current &&
          Date.now() - lastEditAtRef.current < 2500
        if (stale) return
        setArchive(state.archive)
        setMissing(false)
      } else {
        setArchive(null)
        setMissing(true)
      }
    })
    api.openArchive(animalId)
    return () => {
      unsubscribe()
      api.closeArchive()
    }
  }, [animalId])

  // The window becomes focusable when the archive opens; put the caret in
  // the title just like the in-app journal does.
  useEffect(() => {
    if (!archive || focusedOnceRef.current) return
    focusedOnceRef.current = true
    const input = titleRef.current
    input?.focus()
    if (!archive.title) input?.setSelectionRange(0, 0)
    else if (['新牛', '新马'].includes(archive.title)) input?.select()
  }, [archive])

  // Escape closes the paper from anywhere in the stage.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // Losing window focus means the user went elsewhere (another display, the
  // taskbar, or a keyboard app switch); dismiss like Escape.
  useEffect(() => {
    let armed = false
    const timer = window.setTimeout(() => {
      armed = true
    }, 250)
    const onBlur = () => {
      if (armed) onClose()
    }
    window.addEventListener('blur', onBlur)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('blur', onBlur)
    }
  }, [onClose])

  const applyPatch = (patch: AnimalArchivePatch) => {
    setArchive((previous) => (previous ? { ...previous, ...patch } : previous))
    lastEditSeqRef.current += 1
    lastEditAtRef.current = Date.now()
    window.penOverlay?.editArchive({
      animalId,
      seq: lastEditSeqRef.current,
      patch,
    })
  }

  const reminderAt = archive?.reminderAt ?? null
  const reminder = useJournalReminder({
    reminderAt,
    disabled: Boolean(
      archive && (archive.draft || archive.title.trim() === ''),
    ),
    rowId: 'overlay-journal-reminder-row',
    resetKey: animalId,
    onSet: (at) => applyPatch({ reminderAt: at }),
    onClear: () => applyPatch({ reminderAt: null }),
  })

  return (
    <div
      className="journal-screen"
      onPointerDown={(event) => {
        if (event.button !== 0) return
        // The transparent backdrop owns the pointer while the paper is open;
        // a click outside the paper dismisses it, like Escape.
        if ((event.target as Element).closest('.journal')) return
        onClose()
      }}
    >
      {archive ? (
        <div
          className="journal"
          role="dialog"
          aria-label={`${archive.title || '无题'} 的档案`}
        >
          <div className="journal-bar">
            <input
              ref={titleRef}
              className="journal-title"
              title={[
                archive.penName,
                archive.done ? '已吃饱' : '在干活',
                `记录于 ${formatWhen(archive.createdAt)}`,
                `更新于 ${formatWhen(archive.updatedAt)}`,
              ].join('\n')}
              value={archive.title}
              placeholder="这头牛马叫什么？"
              maxLength={ANIMAL_TITLE_MAX}
              spellCheck={false}
              onChange={(event) =>
                applyPatch({ title: event.target.value })
              }
              onBlur={() => {
                const trimmed = archive.title.trim()
                if (trimmed !== archive.title) {
                  applyPatch({ title: trimmed })
                }
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  checklistRef.current?.focusFirst()
                }
              }}
            />
            {reminder.button}
            <button
              className="journal-close"
              aria-label="合上档案"
              onClick={onClose}
            >
              ×
            </button>
          </div>

          {reminder.row}

          <div className="journal-body">
            <ChecklistPaper
              key={archive.animalId}
              ref={checklistRef}
              items={archive.items}
              onChange={(items) => applyPatch({ items })}
            />
          </div>

          {archive.done && (
            <span className="journal-seal" aria-hidden="true">
              已吃饱
            </span>
          )}
        </div>
      ) : (
        <div
          className="journal journal-screen-notice"
          role="dialog"
          aria-label={missing ? '档案已不在' : '正在打开档案'}
        >
          <p>
            {missing
              ? '这头牛马已经不在牧场了。'
              : '正在翻档案……'}
          </p>
          <button className="journal-close" onClick={onClose}>
            合上
          </button>
        </div>
      )}
    </div>
  )
}
