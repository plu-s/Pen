import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ANIMAL_TITLE_MAX } from '@shared/ranch'
import {
  findAnimal,
  isAnimalDone,
  useFieldStore,
} from '../state/store'
import { formatWhen } from '../lib/time'
import {
  formatReminderAt,
  inHours,
  parseDateTimeLocalValue,
  toDateTimeLocalValue,
  tomorrowSameTime,
} from '../lib/reminder'
import { clamp } from '../lib/random'
import { playCue } from '../audio/sound'
import { getSettings, setJournalSize } from '../state/settings'
import { BellIcon } from './BellIcon'
import { ChecklistPaper } from './ChecklistPaper'

const JOURNAL_MIN_WIDTH = 360
const JOURNAL_MIN_HEIGHT = 420

interface JournalSize {
  w: number
  h: number
}

function loadJournalSize(): JournalSize | null {
  const size = getSettings().journalSize
  return size ? { w: size.width, h: size.height } : null
}

function saveJournalSize(size: JournalSize | null): void {
  setJournalSize(size ? { width: size.w, height: size.h } : null)
}

export function AnimalJournal() {
  const pens = useFieldStore((state) => state.pens)
  const journalAnimalId = useFieldStore((state) => state.journalAnimalId)
  const openJournal = useFieldStore((state) => state.openJournal)
  const updateAnimal = useFieldStore((state) => state.updateAnimal)
  const setAnimalReminder = useFieldStore((state) => state.setAnimalReminder)
  const draftAnimalId = useFieldStore((state) => state.draftAnimalId)
  const requestDeleteAnimal = useFieldStore(
    (state) => state.requestDeleteAnimal,
  )

  const found = journalAnimalId ? findAnimal(pens, journalAnimalId) : null
  const done = found ? isAnimalDone(found.animal) : false
  const titleRef = useRef<HTMLInputElement>(null)
  const [journalSize, setJournalSize] = useState<JournalSize | null>(
    () => loadJournalSize(),
  )
  // Tracked separately so a window resize re-clamps the *displayed* paper
  // without destroying the remembered size (it stays in journalSize).
  const [viewport, setViewport] = useState(() => ({
    w: window.innerWidth,
    h: window.innerHeight,
  }))
  const soundedAnimalRef = useRef<string | null>(null)
  const [reminderOpen, setReminderOpen] = useState(false)
  const [reminderDraft, setReminderDraft] = useState('')
  const [reminderError, setReminderError] = useState<string | null>(null)
  const reminderInputRef = useRef<HTMLInputElement>(null)
  const reminderButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const onResize = () =>
      setViewport({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // The reminder strip is per-entry; switching entries closes it.
  useEffect(() => {
    setReminderOpen(false)
    setReminderError(null)
  }, [found?.animal.id])

  useEffect(() => {
    if (reminderOpen) reminderInputRef.current?.focus()
  }, [reminderOpen])

  // Paper for the journal itself: opening, closing, and switching entries.
  useEffect(() => {
    const id = found?.animal.id ?? null
    if (id && id !== soundedAnimalRef.current) playCue('paper-open')
    else if (!id && soundedAnimalRef.current) playCue('paper-close')
    soundedAnimalRef.current = id
  }, [found?.animal.id])

  // Opening focus: the title, just like before.
  useEffect(() => {
    if (!found) return
    const input = titleRef.current
    input?.focus()
    if (!found.animal.title) input?.setSelectionRange(0, 0)
    else if (['新牛', '新马'].includes(found.animal.title)) input?.select()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [found?.animal.id])

  const reminderAt = found?.animal.reminderAt ?? null
  // Reminders belong to a named entry; a draft can vanish when the journal
  // closes, so setting one on it would be misleading.
  const reminderDisabled = Boolean(found && draftAnimalId === found.animal.id)
  const reminderDue = reminderAt !== null && reminderAt <= Date.now()
  const reminderLabel =
    reminderAt === null
      ? '提醒'
      : reminderDue
        ? '提醒到啦'
        : formatReminderAt(reminderAt)

  const closeReminderRow = (sound = true) => {
    setReminderOpen(false)
    setReminderError(null)
    if (sound) playCue('paper-close')
    reminderButtonRef.current?.focus()
  }

  const toggleReminder = () => {
    if (!found || reminderDisabled) return
    if (reminderOpen) {
      closeReminderRow()
      return
    }
    const base =
      reminderAt !== null && reminderAt > Date.now()
        ? reminderAt
        : inHours(1)
    setReminderDraft(toDateTimeLocalValue(base))
    setReminderError(null)
    setReminderOpen(true)
    playCue('paper-open')
  }

  const setReminderPreset = (at: number) => {
    setReminderDraft(toDateTimeLocalValue(at))
    setReminderError(null)
  }

  const applyReminder = () => {
    if (!found || reminderDisabled) return
    const at = parseDateTimeLocalValue(reminderDraft)
    if (at === null) {
      setReminderError('请选择一个有效的时间')
      return
    }
    if (at <= Date.now()) {
      setReminderError('提醒时间需要晚于现在')
      return
    }
    setAnimalReminder(found.pen.id, found.animal.id, at)
    setReminderError(null)
    setReminderOpen(false)
    playCue('tick')
    reminderButtonRef.current?.focus()
  }

  const clearReminder = () => {
    if (!found) return
    setAnimalReminder(found.pen.id, found.animal.id, null)
    closeReminderRow(false)
    playCue('wood')
  }

  const applyJournalSize = (size: JournalSize): JournalSize => {
    const next = {
      w: clamp(size.w, JOURNAL_MIN_WIDTH, window.innerWidth - 64),
      h: clamp(size.h, JOURNAL_MIN_HEIGHT, window.innerHeight - 64),
    }
    setJournalSize(next)
    return next
  }

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const handle = event.currentTarget
    const journal = handle.closest('.journal') as HTMLElement | null
    if (!journal) return
    const startX = event.clientX
    const startY = event.clientY
    const startWidth = journal.getBoundingClientRect().width
    const startHeight = journal.getBoundingClientRect().height
    let latest: JournalSize | null = null
    const onMove = (moveEvent: PointerEvent) => {
      latest = applyJournalSize({
        w: startWidth + moveEvent.clientX - startX,
        h: startHeight + moveEvent.clientY - startY,
      })
    }
    const onUp = () => {
      handle.removeEventListener('pointermove', onMove)
      handle.removeEventListener('pointerup', onUp)
      handle.removeEventListener('pointercancel', onUp)
      if (latest) saveJournalSize(latest)
    }
    handle.setPointerCapture(event.pointerId)
    handle.addEventListener('pointermove', onMove)
    handle.addEventListener('pointerup', onUp)
    handle.addEventListener('pointercancel', onUp)
  }

  const resetJournalSize = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.stopPropagation()
    setJournalSize(null)
    saveJournalSize(null)
  }

  const handleResizeKeyDown = (
    event: ReactKeyboardEvent<HTMLDivElement>,
  ) => {
    const step = event.shiftKey ? 64 : 20
    let dw = 0
    let dh = 0
    if (event.key === 'ArrowRight') dw = step
    else if (event.key === 'ArrowLeft') dw = -step
    else if (event.key === 'ArrowDown') dh = step
    else if (event.key === 'ArrowUp') dh = -step
    else return
    event.preventDefault()
    event.stopPropagation()
    const journal = event.currentTarget.closest('.journal') as HTMLElement | null
    if (!journal) return
    const rect = journal.getBoundingClientRect()
    saveJournalSize(
      applyJournalSize({ w: rect.width + dw, h: rect.height + dh }),
    )
  }

  // Clamp a remembered size against the current viewport at render time;
  // `viewport` is tracked so window resizes re-clamp while the journal is open.
  const sizeStyle = journalSize
    ? {
        width: Math.min(journalSize.w, viewport.w - 64),
        height: Math.min(journalSize.h, viewport.h - 64),
      }
    : undefined

  return (
    <AnimatePresence>
      {found && (
        <motion.div
          className="overlay journal-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) openJournal(null)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
              event.stopPropagation()
              openJournal(null)
            }
          }}
        >
          <motion.div
            className="journal"
            role="dialog"
            aria-modal="true"
            aria-label={`${found.animal.title || '无题'} 的档案`}
            style={sizeStyle}
            initial={{ opacity: 0, y: 24, scale: 0.97, rotate: -0.4 }}
            animate={{ opacity: 1, y: 0, scale: 1, rotate: -0.35 }}
            exit={{ opacity: 0, y: 18, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 340, damping: 30 }}
          >
            <div className="journal-bar">
              <input
                ref={titleRef}
                className="journal-title"
                title={[
                  found.pen.name,
                  done ? '已吃饱' : '在干活',
                  `记录于 ${formatWhen(found.animal.createdAt)}`,
                  `更新于 ${formatWhen(found.animal.updatedAt)}`,
                ].join('\n')}
                value={found.animal.title}
                placeholder="这头牛马叫什么？"
                maxLength={ANIMAL_TITLE_MAX}
                spellCheck={false}
                onChange={(event) =>
                  updateAnimal(found.pen.id, found.animal.id, {
                    title: event.target.value,
                  })
                }
                onBlur={() => {
                  const trimmed = found.animal.title.trim()
                  if (trimmed !== found.animal.title) {
                    updateAnimal(found.pen.id, found.animal.id, {
                      title: trimmed,
                    })
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    document
                      .querySelector<HTMLInputElement>(
                        '.journal-checklist .checklist-input',
                      )
                      ?.focus()
                  }
                }}
              />
              <button
                ref={reminderButtonRef}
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
                  reminderOpen ? 'journal-reminder-row' : undefined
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
                className="ink-danger journal-delete"
                onClick={() =>
                  requestDeleteAnimal(found.pen.id, found.animal.id)
                }
              >
                赶走
              </button>
              <button
                className="journal-close"
                aria-label="合上档案"
                onClick={() => openJournal(null)}
              >
                ×
              </button>
            </div>

            {reminderOpen && found && (
              <div
                id="journal-reminder-row"
                className="journal-reminder-row"
                role="group"
                aria-label="设置提醒"
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.preventDefault()
                    event.stopPropagation()
                    closeReminderRow()
                  }
                }}
              >
                <div className="journal-reminder-head">
                  <BellIcon />
                  {reminderAt !== null && (
                    <span className="journal-reminder-status">
                      已设：{formatReminderAt(reminderAt)}
                    </span>
                  )}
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
                  onClick={() => closeReminderRow()}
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
              <ChecklistPaper
                items={found.animal.items}
                onChange={(items) =>
                  updateAnimal(found.pen.id, found.animal.id, { items })
                }
                onToggle={() => playCue('tick')}
              />
            </div>

            <div
              className="journal-resize"
              role="separator"
              aria-label="调整档案大小"
              tabIndex={0}
              onPointerDown={startResize}
              onDoubleClick={resetJournalSize}
              onKeyDown={handleResizeKeyDown}
            >
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M5 15 L15 5 M9.5 15 L15 9.5 M5 9.5 L9.5 5" />
              </svg>
            </div>

            {done && (
              <span className="journal-seal" aria-hidden="true">
                已吃饱
              </span>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
