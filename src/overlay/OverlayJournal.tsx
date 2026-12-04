import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import type { AnimalArchive, AnimalArchivePatch } from '@shared/protocol'
import { ANIMAL_NOTES_MAX, ANIMAL_TITLE_MAX } from '@shared/ranch'
import {
  formatReminderAt,
  inHours,
  parseDateTimeLocalValue,
  toDateTimeLocalValue,
  tomorrowSameTime,
} from '../lib/reminder'
import { formatWhen } from '../lib/time'
import { toggleTaskAt } from '../lib/markdown'
import { MarkdownView } from '../ui/MarkdownView'
import { BellIcon } from '../ui/BellIcon'

type NotesMode = 'edit' | 'view'
type NotesFocus = 'textarea' | 'view'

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
  const [notesMode, setNotesMode] = useState<NotesMode>('edit')
  const [reminderOpen, setReminderOpen] = useState(false)
  const [reminderDraft, setReminderDraft] = useState('')
  const [reminderError, setReminderError] = useState<string | null>(null)

  const titleRef = useRef<HTMLInputElement>(null)
  const notesRef = useRef<HTMLTextAreaElement>(null)
  const notesViewRef = useRef<HTMLDivElement>(null)
  const reminderInputRef = useRef<HTMLInputElement>(null)
  const pendingFocusRef = useRef<NotesFocus | null>(null)
  const focusedOnceRef = useRef(false)

  useEffect(() => {
    const api = window.penOverlay
    if (!api) return
    const unsubscribe = api.onArchiveState((state) => {
      if (state.animalId !== animalId) return
      if (state.archive) {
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

  useEffect(() => {
    const target = pendingFocusRef.current
    if (!target) return
    pendingFocusRef.current = null
    if (target === 'textarea') notesRef.current?.focus()
    else notesViewRef.current?.focus()
  }, [notesMode])

  useEffect(() => {
    if (reminderOpen) reminderInputRef.current?.focus()
  }, [reminderOpen])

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
    window.penOverlay?.editArchive({ animalId, patch })
  }

  const switchNotesMode = (next: NotesMode, focus: NotesFocus) => {
    if (next === notesMode) {
      ;(focus === 'textarea' ? notesRef : notesViewRef).current?.focus()
      return
    }
    pendingFocusRef.current = focus
    setNotesMode(next)
  }

  const handleTab = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab' || event.shiftKey) return
    if (event.nativeEvent.isComposing) return
    const target = event.target as HTMLElement
    if (
      target !== titleRef.current &&
      target !== notesRef.current &&
      target !== notesViewRef.current
    ) {
      return
    }
    event.preventDefault()
    if (notesMode === 'edit') switchNotesMode('view', 'view')
    else switchNotesMode('edit', 'textarea')
  }

  const reminderAt = archive?.reminderAt ?? null
  const reminderDisabled = Boolean(
    archive && (archive.draft || archive.title.trim() === ''),
  )
  const reminderDue = reminderAt !== null && reminderAt <= Date.now()
  const reminderLabel =
    reminderAt === null
      ? '提醒'
      : reminderDue
        ? '提醒到啦'
        : formatReminderAt(reminderAt)

  const toggleReminder = () => {
    if (!archive || reminderDisabled) return
    if (reminderOpen) {
      setReminderOpen(false)
      setReminderError(null)
      return
    }
    const base =
      reminderAt !== null && reminderAt > Date.now()
        ? reminderAt
        : inHours(1)
    setReminderDraft(toDateTimeLocalValue(base))
    setReminderError(null)
    setReminderOpen(true)
  }

  const setReminderPreset = (at: number) => {
    setReminderDraft(toDateTimeLocalValue(at))
    setReminderError(null)
  }

  const applyReminder = () => {
    if (!archive || reminderDisabled) return
    const at = parseDateTimeLocalValue(reminderDraft)
    if (at === null) {
      setReminderError('请选择一个有效的时间')
      return
    }
    if (at <= Date.now()) {
      setReminderError('提醒时间需要晚于现在')
      return
    }
    applyPatch({ reminderAt: at })
    setReminderError(null)
    setReminderOpen(false)
  }

  const clearReminder = () => {
    if (!archive) return
    applyPatch({ reminderAt: null })
    setReminderOpen(false)
    setReminderError(null)
  }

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
          onKeyDown={handleTab}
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
                  switchNotesMode('edit', 'textarea')
                }
              }}
            />
            <button
              type="button"
              className={`journal-reminder${
                reminderAt !== null ? ' is-set' : ''
              }`}
              title={
                reminderDisabled
                  ? '先给这头牛马起个名字，再设提醒'
                  : reminderAt !== null
                    ? `提醒：${formatReminderAt(reminderAt)}`
                    : '设个提醒'
              }
              aria-expanded={reminderOpen}
              aria-controls={
                reminderOpen ? 'overlay-journal-reminder-row' : undefined
              }
              aria-label={
                reminderDisabled
                  ? '先给这头牛马起个名字，再设提醒'
                  : reminderAt !== null
                    ? `提醒：${formatReminderAt(reminderAt)}`
                    : '设个提醒'
              }
              disabled={reminderDisabled}
              onClick={toggleReminder}
            >
              <BellIcon />
              <span className="journal-reminder-text">{reminderLabel}</span>
            </button>
            <button
              className="journal-close"
              aria-label="合上档案"
              onClick={onClose}
            >
              ×
            </button>
          </div>

          {reminderOpen && (
            <div
              id="overlay-journal-reminder-row"
              className="journal-reminder-row"
              role="group"
              aria-label="设置提醒"
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault()
                  event.stopPropagation()
                  setReminderOpen(false)
                  setReminderError(null)
                }
              }}
            >
              <span className="journal-reminder-head">
                <BellIcon />
                {reminderAt !== null
                  ? `已设：${formatReminderAt(reminderAt)}`
                  : '到点后，牛马会淡入并出现在屏幕上走动'}
              </span>
              <div className="journal-reminder-quick">
                <button
                  type="button"
                  className="reminder-preset"
                  onClick={() => setReminderPreset(inHours(6))}
                >
                  +6 小时
                </button>
                <button
                  type="button"
                  className="reminder-preset"
                  onClick={() => setReminderPreset(tomorrowSameTime())}
                >
                  明天此时
                </button>
                <button
                  type="button"
                  className="reminder-preset"
                  onClick={() => setReminderPreset(inHours(7 * 24))}
                >
                  一周后
                </button>
              </div>
              <input
                ref={reminderInputRef}
                className="journal-reminder-input"
                type="datetime-local"
                value={reminderDraft}
                min={toDateTimeLocalValue(Date.now())}
                step={60}
                aria-label="提醒时间"
                onChange={(event) => {
                  setReminderDraft(event.target.value)
                  setReminderError(null)
                }}
                onKeyDown={(event) => {
                  if (
                    event.key === 'Enter' &&
                    !event.nativeEvent.isComposing
                  ) {
                    event.preventDefault()
                    applyReminder()
                  }
                }}
              />
              <button
                type="button"
                className="paper-btn journal-reminder-set"
                onClick={applyReminder}
              >
                设好
              </button>
              {reminderAt !== null && (
                <button
                  type="button"
                  className="ink-danger"
                  onClick={clearReminder}
                >
                  清除提醒
                </button>
              )}
              <button
                type="button"
                className="journal-reminder-close"
                aria-label="收起提醒设置"
                onClick={() => {
                  setReminderOpen(false)
                  setReminderError(null)
                }}
              >
                ×
              </button>
              {reminderError && (
                <p className="journal-reminder-error" role="alert">
                  {reminderError}
                </p>
              )}
            </div>
          )}

          <div className="journal-body">
            {notesMode === 'edit' ? (
              <textarea
                ref={notesRef}
                id="overlay-animal-notes"
                className="journal-notes"
                aria-label="草料备注"
                value={archive.notes}
                placeholder="支持Markdown格式，Tab键切换显示……"
                maxLength={ANIMAL_NOTES_MAX}
                onChange={(event) =>
                  applyPatch({ notes: event.target.value })
                }
              />
            ) : (
              <div
                ref={notesViewRef}
                className="journal-notes-view"
                tabIndex={-1}
                role="region"
                aria-label="誊清的草料"
              >
                <MarkdownView
                  source={archive.notes}
                  onToggleTask={(taskIndex) =>
                    applyPatch({
                      notes: toggleTaskAt(archive.notes, taskIndex),
                    })
                  }
                />
              </div>
            )}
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
