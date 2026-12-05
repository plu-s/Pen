import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { isAnimalDone, useFieldStore } from '../state/store'
import { temperLevelOf } from '../lib/temper'
import { playCue } from '../audio/sound'
import type { Animal, Pen } from '../state/types'

interface Snippet {
  text: string
  markStart: number
  markEnd: number
}

interface SearchHit {
  pen: Pen
  animal: Animal
  titleMatch: boolean
  snippet: Snippet | null
}

function findHits(pens: Pen[], rawQuery: string): SearchHit[] {
  const query = rawQuery.trim().toLowerCase()
  if (!query) return []
  const titleHits: SearchHit[] = []
  const itemHits: SearchHit[] = []
  for (const pen of pens) {
    for (const animal of pen.animals) {
      if (animal.title.toLowerCase().includes(query)) {
        titleHits.push({ pen, animal, titleMatch: true, snippet: null })
        continue
      }
      for (const item of animal.items) {
        const text = item.text
        const index = text.toLowerCase().indexOf(query)
        if (index < 0) continue
        const start = Math.max(0, index - 14)
        const end = Math.min(text.length, index + query.length + 28)
        const prefix = start > 0 ? '…' : ''
        const suffix = end < text.length ? '…' : ''
        const markStart = prefix.length + (index - start)
        itemHits.push({
          pen,
          animal,
          titleMatch: false,
          snippet: {
            text: prefix + text.slice(start, end) + suffix,
            markStart,
            markEnd: markStart + query.length,
          },
        })
        // One row per animal is enough; the first matching item wins.
        break
      }
    }
  }
  return [...titleHits, ...itemHits]
}

function Marked({
  text,
  start,
  end,
}: {
  text: string
  start: number
  end: number
}): ReactNode {
  if (start < 0 || end <= start) return text
  return (
    <>
      {text.slice(0, start)}
      <mark className="animal-search-mark">{text.slice(start, end)}</mark>
      {text.slice(end)}
    </>
  )
}

export function AnimalSearch() {
  const pens = useFieldStore((state) => state.pens)
  const searchOpen = useFieldStore((state) => state.searchOpen)
  const closeSearch = useFieldStore((state) => state.closeSearch)
  const focusPen = useFieldStore((state) => state.focusPen)
  const openJournal = useFieldStore((state) => state.openJournal)

  const [text, setText] = useState('')
  const [selected, setSelected] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const query = text.trim().toLowerCase()
  const hits = useMemo(() => findHits(pens, text), [pens, text])

  useEffect(() => {
    if (searchOpen) inputRef.current?.focus()
  }, [searchOpen])

  useEffect(() => {
    setSelected(0)
  }, [query])

  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-hit="${selected}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [selected, hits.length])

  const openHit = (hit: SearchHit) => {
    closeSearch()
    if (useFieldStore.getState().focusedPenId !== hit.pen.id) {
      focusPen(hit.pen.id)
    }
    openJournal(hit.animal.id)
  }

  const handleInputKeyDown = (event: ReactKeyboardEvent) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown') {
      if (hits.length === 0) return
      event.preventDefault()
      playCue('tick')
      setSelected((current) => (current + 1) % hits.length)
    } else if (event.key === 'ArrowUp') {
      if (hits.length === 0) return
      event.preventDefault()
      playCue('tick')
      setSelected(
        (current) => (current - 1 + hits.length) % hits.length,
      )
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const hit = hits[selected]
      if (hit) openHit(hit)
    }
  }

  const trimmed = text.trim()

  return (
    <AnimatePresence>
      {searchOpen && (
        <motion.div
          className="overlay search-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) closeSearch()
          }}
        >
          <motion.div
            className="animal-search"
            role="dialog"
            aria-modal="true"
            aria-label="找牛马"
            initial={{ opacity: 0, y: 18, scale: 0.98, rotate: 0.6 }}
            animate={{ opacity: 1, y: 0, scale: 1, rotate: 0.4 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 360, damping: 30 }}
          >
            <div className="animal-search-row">
              <svg
                className="animal-search-icon"
                viewBox="0 0 16 16"
                aria-hidden="true"
              >
                <circle cx="6.5" cy="6.5" r="4.6" />
                <path d="M10 10 L14.5 14.5" />
              </svg>
              <input
                ref={inputRef}
                className="animal-search-input"
                value={text}
                placeholder="找牛马…"
                spellCheck={false}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={handleInputKeyDown}
                aria-label="搜索牛马"
              />
              <button
                className="journal-close"
                aria-label="收起找牛"
                onClick={closeSearch}
              >
                ×
              </button>
            </div>

            <div className="animal-search-list" ref={listRef}>
              {hits.map((hit, index) => (
                <button
                  key={hit.animal.id}
                  type="button"
                  data-hit={index}
                  className={`animal-search-hit${
                    index === selected ? ' is-selected' : ''
                  }`}
                  onMouseEnter={() => setSelected(index)}
                  onClick={() => openHit(hit)}
                  aria-label={`打开 ${hit.animal.title || '无题'} 的档案`}
                >
                  <i
                    className="pen-sidebar-spot"
                    data-tone={
                      isAnimalDone(hit.animal)
                        ? 'done'
                        : temperLevelOf(hit.animal.temper)
                    }
                    aria-hidden="true"
                  />
                  <span className="animal-search-hit-main">
                    <span className="animal-search-hit-title">
                      <Marked
                        text={hit.animal.title || '无题'}
                        start={
                          hit.titleMatch
                            ? hit.animal.title.toLowerCase().indexOf(query)
                            : -1
                        }
                        end={
                          hit.titleMatch
                            ? hit.animal.title.toLowerCase().indexOf(query) +
                              query.length
                            : -1
                        }
                      />
                    </span>
                    <span className="animal-search-hit-meta">
                      {hit.animal.kind === 'horse' ? '马' : '牛'} ·{' '}
                      {hit.pen.name}
                      {isAnimalDone(hit.animal) ? ' · 已吃饱' : ''}
                    </span>
                    {hit.snippet && (
                      <span className="animal-search-hit-snippet">
                        <Marked
                          text={hit.snippet.text}
                          start={hit.snippet.markStart}
                          end={hit.snippet.markEnd}
                        />
                      </span>
                    )}
                  </span>
                </button>
              ))}

              {trimmed && hits.length === 0 && (
                <p className="animal-search-empty">
                  没有找到「{trimmed}」
                </p>
              )}
            </div>

            {trimmed && (
              <div className="animal-search-foot">
                <span>找到 {hits.length} 头牛马</span>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
