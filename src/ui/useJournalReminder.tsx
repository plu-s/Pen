import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { SoundCue } from '../audio/sound'
import {
  formatReminderAt,
  inHours,
  parseDateTimeLocalValue,
  toDateTimeLocalValue,
  tomorrowSameTime,
} from '../lib/reminder'
import { BellIcon } from './BellIcon'

/** The cues the reminder area itself produces. */
type ReminderCue = Extract<SoundCue, 'paper-open' | 'paper-close' | 'tick' | 'wood'>

interface UseJournalReminderOptions {
  /** The animal's current reminder, or null for none. */
  reminderAt: number | null
  /** Reminders belong to named, non-draft entries. */
  disabled: boolean
  /** DOM id of the expanded row (aria-controls). */
  rowId: string
  /** Changing this closes the strip: it is per-entry, like the journal. */
  resetKey: string | number | null
  onSet: (at: number) => void
  onClear: () => void
  /** Optional feedback (the pasture journal plays its paper sounds). */
  onCue?: (cue: ReminderCue) => void
}

export interface JournalReminderArea {
  /** The toolbar button (goes inside the journal bar). */
  button: ReactNode
  /** The expanded reminder row (goes right after the journal bar). */
  row: ReactNode
}

/**
 * The shared reminder controls of both journals — the pasture paper and the
 * on-screen overlay paper. One implementation keeps the two from drifting
 * apart: the same enable rule, the same presets, the same validation text.
 * The DOM shape mirrors the journals: the button stays inside `.journal-bar`
 * while the row renders as its own block, so existing CSS applies unchanged.
 */
export function useJournalReminder({
  reminderAt,
  disabled,
  rowId,
  resetKey,
  onSet,
  onClear,
  onCue,
}: UseJournalReminderOptions): JournalReminderArea {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)

  // The strip is per-entry; switching entries (or papers) closes it.
  useEffect(() => {
    setOpen(false)
    setError(null)
  }, [resetKey])

  useEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open])

  const reminderDue = reminderAt !== null && reminderAt <= Date.now()
  const label =
    reminderAt === null
      ? '提醒'
      : reminderDue
        ? '提醒到啦'
        : formatReminderAt(reminderAt)
  const hint = disabled
    ? '先给这头牛马起个名字，再设提醒'
    : reminderAt !== null
      ? `提醒：${formatReminderAt(reminderAt)}`
      : '设个提醒'

  const closeRow = (focusButton = true) => {
    setOpen(false)
    setError(null)
    onCue?.('paper-close')
    if (focusButton) buttonRef.current?.focus()
  }

  const toggle = () => {
    if (disabled) return
    if (open) {
      closeRow()
      return
    }
    const base =
      reminderAt !== null && reminderAt > Date.now() ? reminderAt : inHours(1)
    setDraft(toDateTimeLocalValue(base))
    setError(null)
    setOpen(true)
    onCue?.('paper-open')
  }

  const apply = () => {
    if (disabled) return
    const at = parseDateTimeLocalValue(draft)
    if (at === null) {
      setError('请选择一个有效的时间')
      return
    }
    if (at <= Date.now()) {
      setError('提醒时间需要晚于现在')
      return
    }
    onSet(at)
    setError(null)
    setOpen(false)
    onCue?.('tick')
    buttonRef.current?.focus()
  }

  const clear = () => {
    onClear()
    setOpen(false)
    setError(null)
    onCue?.('wood')
    buttonRef.current?.focus()
  }

  const button = (
    <button
      ref={buttonRef}
      type="button"
      className={`journal-reminder${reminderAt !== null ? ' is-set' : ''}`}
      title={hint}
      aria-label={hint}
      aria-expanded={open}
      aria-controls={open ? rowId : undefined}
      disabled={disabled}
      onClick={toggle}
    >
      <BellIcon />
      <span className="journal-reminder-text">{label}</span>
    </button>
  )

  const row = open && (
    <div
      id={rowId}
      className="journal-reminder-row"
      role="group"
      aria-label="设置提醒"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.preventDefault()
          event.stopPropagation()
          closeRow()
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
            onClick={() => {
              setDraft(toDateTimeLocalValue(inHours(6)))
              setError(null)
            }}
          >
            +6 小时
          </button>
          <button
            type="button"
            className="reminder-preset"
            onClick={() => {
              setDraft(toDateTimeLocalValue(tomorrowSameTime()))
              setError(null)
            }}
          >
            明天此时
          </button>
          <button
            type="button"
            className="reminder-preset"
            onClick={() => {
              setDraft(toDateTimeLocalValue(inHours(7 * 24)))
              setError(null)
            }}
          >
            一周后
          </button>
        </div>
      </div>
      <input
        ref={inputRef}
        className="journal-reminder-input"
        type="datetime-local"
        value={draft}
        min={toDateTimeLocalValue(Date.now())}
        step={60}
        aria-label="提醒时间"
        onChange={(event) => {
          setDraft(event.target.value)
          setError(null)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault()
            apply()
          }
        }}
      />
      <button type="button" className="paper-btn journal-reminder-set" onClick={apply}>
        设好
      </button>
      {reminderAt !== null && (
        <button type="button" className="ink-danger" onClick={clear}>
          清除提醒
        </button>
      )}
      <button
        type="button"
        className="journal-reminder-close"
        aria-label="收起提醒设置"
        onClick={() => closeRow()}
      >
        ×
      </button>
      {error && (
        <p className="journal-reminder-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )

  return { button, row }
}
