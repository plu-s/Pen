import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { isAnimalDone, useFieldStore } from '../state/store'
import type { Animal, Pen } from '../state/types'
import {
  getSettings,
  setOnboardingDone,
  subscribeSettings,
} from '../state/settings'

type StepKey =
  | 'createPen'
  | 'addAnimal'
  | 'enterPen'
  | 'viewJournal'
  | 'setReminder'
  | 'temper'
  | 'progress'
  | 'grazing'

interface GuideStep {
  key: StepKey
  label: string
  instruction: string
  detail: string
}

const STEPS: GuideStep[] = [
  {
    key: 'createPen',
    label: '建圈',
    instruction: '点牧场主，选「新建牛马圈」',
    detail: '他会递出小菜单；给圈起个名字。',
  },
  {
    key: 'addAnimal',
    label: '添牛马',
    instruction: '点圈里的「+」，添一头牛马',
    detail: '在档案里起个名字再合上，它就会留下。',
  },
  {
    key: 'enterPen',
    label: '进圈',
    instruction: '双击圈里的空地，进圈看看',
    detail: '围栏或圈牌也可以；进去后左侧会挂出牛马纸签。',
  },
  {
    key: 'viewJournal',
    label: '看档案',
    instruction: '双击牛马，打开它的档案',
    detail: '在档案里改名字、写备注，或把它赶走。',
  },
  {
    key: 'setReminder',
    label: '设提醒',
    instruction: '在档案里点小铃铛，设个提醒',
    detail: '选个时间按「设好」；到点后它会淡入并出现在屏幕上走动，双击就能赶走。',
  },
  {
    key: 'temper',
    label: '调脾气',
    instruction: '按住牛马不放，调一调暴躁值',
    detail: '按得越久越暴躁；松手后保存。',
  },
  {
    key: 'progress',
    label: '吃饱',
    instruction: '滚轮停在牛马身上，推到最大',
    detail: '长到最大就是吃饱，这件事就完成了。',
  },
  {
    key: 'grazing',
    label: '放养',
    instruction: '单击圈牌，选「放出去吃草」',
    detail: '整圈牛马会散落到屏幕上吃草；双击它们会受惊跑开，再点圈牌可「赶回牛马圈」。',
  },
]

type CompletedMap = Record<StepKey, boolean>

function allAnimals(pens: Pen[]): Animal[] {
  return pens.flatMap((pen) => pen.animals)
}

function inferCompleted(
  pens: Pen[],
  focusedPenId: string | null,
  draftPenId: string | null,
): CompletedMap {
  const committed = draftPenId
    ? pens.filter((pen) => pen.id !== draftPenId)
    : pens
  const animals = allAnimals(committed)
  return {
    createPen: committed.length > 0,
    addAnimal: animals.length > 0,
    enterPen: focusedPenId !== null,
    viewJournal: false,
    setReminder: animals.some((animal) => animal.reminderAt !== null),
    temper: animals.some((animal) => animal.temper > 0.001),
    progress: animals.some(isAnimalDone),
    // A released herd is transient and never persisted, so the mark effect
    // observes it live; a fresh mount always starts with nothing out.
    grazing: false,
  }
}

/** A large, not-yet-finished animal makes both hold and wheel steps short. */
function pickGuideAnimal(
  pens: Pen[],
  focusedPenId: string | null,
): Animal | null {
  const scoped = focusedPenId
    ? pens.filter((pen) => pen.id === focusedPenId)
    : []
  const pool = allAnimals(scoped.length > 0 ? scoped : pens).filter(
    (animal) => !isAnimalDone(animal),
  )
  pool.sort((a, b) => b.scale - a.scale)
  return pool[0] ?? null
}

export function OnboardingGuide() {
  const pens = useFieldStore((state) => state.pens)
  const focusedPenId = useFieldStore((state) => state.focusedPenId)
  const journalAnimalId = useFieldStore((state) => state.journalAnimalId)
  const editingPenId = useFieldStore((state) => state.editingPenId)
  const draftPenId = useFieldStore((state) => state.draftPenId)
  const grazingPenIds = useFieldStore((state) => state.grazingPenIds)
  const onboardingDone = useSyncExternalStore(
    subscribeSettings,
    () => getSettings().onboardingDone,
    () => getSettings().onboardingDone,
  )

  const [completed, setCompleted] = useState<CompletedMap>(() => {
    const state = useFieldStore.getState()
    return inferCompleted(state.pens, state.focusedPenId, state.draftPenId)
  })
  const completedRef = useRef(completed)
  const [skipped, setSkipped] = useState(false)
  const [completion, setCompletion] = useState(false)
  const finishedRef = useRef(false)
  const ringRef = useRef<HTMLDivElement>(null)
  const previousTemperRef = useRef<Map<string, number>>(new Map())

  const mark = useCallback((key: StepKey) => {
    if (completedRef.current[key]) return
    const next = { ...completedRef.current, [key]: true }
    completedRef.current = next
    setCompleted(next)
  }, [])

  useEffect(() => {
    const committed = draftPenId
      ? pens.filter((pen) => pen.id !== draftPenId)
      : pens
    const animals = allAnimals(committed)
    if (committed.length > 0) mark('createPen')
    if (animals.length > 0 && journalAnimalId === null) mark('addAnimal')
    if (focusedPenId) mark('enterPen')
    if (animals.some((animal) => animal.reminderAt !== null)) {
      mark('setReminder')
    }
    if (animals.some(isAnimalDone)) mark('progress')
    if (grazingPenIds.length > 0) mark('grazing')

    let temperChanged = false
    const next = new Map<string, number>()
    for (const animal of animals) {
      next.set(animal.id, animal.temper)
      const before = previousTemperRef.current.get(animal.id)
      if (before !== undefined && Math.abs(before - animal.temper) > 0.001) {
        temperChanged = true
      }
    }
    previousTemperRef.current = next
    if (temperChanged) mark('temper')
  }, [pens, focusedPenId, journalAnimalId, draftPenId, grazingPenIds, mark])

  const currentStep =
    STEPS.find((step) => !completed[step.key]) ?? null
  const active = !onboardingDone && !skipped
  const showCard = (active && currentStep !== null) || completion

  const guideAnimal = useMemo(
    () => pickGuideAnimal(pens, focusedPenId),
    [pens, focusedPenId],
  )
  const committedPens = useMemo(
    () => (draftPenId ? pens.filter((pen) => pen.id !== draftPenId) : pens),
    [pens, draftPenId],
  )
  const needsAnimal =
    currentStep?.key === 'viewJournal' ||
    currentStep?.key === 'setReminder' ||
    currentStep?.key === 'temper' ||
    currentStep?.key === 'progress'
  const animalMissing = needsAnimal && !guideAnimal

  useEffect(() => {
    if (!active) return
    const onDoubleClick = (event: MouseEvent) => {
      const target = event.target as Element | null
      if (target?.closest('.animal-hit')) mark('viewJournal')
    }
    window.addEventListener('dblclick', onDoubleClick, true)
    return () => window.removeEventListener('dblclick', onDoubleClick, true)
  }, [active, mark])

  useEffect(() => {
    if (!active || currentStep !== null || finishedRef.current) return
    finishedRef.current = true
    setCompletion(true)
    setOnboardingDone(true)
  }, [active, currentStep])

  useEffect(() => {
    if (!completion) return
    const timer = window.setTimeout(() => setCompletion(false), 4200)
    return () => window.clearTimeout(timer)
  }, [completion])

  const targetSelector = useMemo(() => {
    if (!active || !currentStep || completion) return null
    if (currentStep.key === 'createPen') {
      return editingPenId ? '.sign-editor input' : '.rancher-hit'
    }
    if (currentStep.key === 'addAnimal') {
      return '.pen-add-animal'
    }
    if (currentStep.key === 'enterPen') {
      return pens[0]
        ? `[data-pen-id="${CSS.escape(pens[0].id)}"] .pen-hit`
        : '.pen-hit'
    }
    if (currentStep.key === 'setReminder') {
      // The reminder lives in the journal; point at the animal to open it.
      return journalAnimalId
        ? '.journal-reminder'
        : guideAnimal
          ? `[data-animal-id="${CSS.escape(guideAnimal.id)}"] .animal-hit`
          : '.pen-add-animal'
    }
    if (currentStep.key === 'grazing') {
      // Opening the pen menu happens on the sign. Prefer a pen that actually
      // has a herd, and stay on the focused pen when it can be released.
      const pen =
        committedPens.find(
          (item) => item.id === focusedPenId && item.animals.length > 0,
        ) ??
        committedPens.find((item) => item.animals.length > 0) ??
        committedPens.find((item) => item.id === focusedPenId) ??
        committedPens[0]
      return pen
        ? `[data-sign-pen-id="${CSS.escape(pen.id)}"]`
        : '.rancher-hit'
    }
    return guideAnimal
      ? `[data-animal-id="${CSS.escape(guideAnimal.id)}"] .animal-hit`
      : '.pen-add-animal'
  }, [
    active,
    currentStep,
    completion,
    editingPenId,
    pens,
    guideAnimal,
    journalAnimalId,
    committedPens,
    focusedPenId,
  ])

  useEffect(() => {
    const ring = ringRef.current
    if (!ring) return
    if (!targetSelector) {
      ring.style.display = 'none'
      return
    }
    // The sign editor (z 80) and the journal layer (z 100) float above the
    // guide ring (z 64); lift the ring only for these targets so the named
    // input and the reminder bell stay highlighted.
    ring.style.zIndex = targetSelector.includes('.sign-editor')
      ? '82'
      : targetSelector.includes('.journal-reminder')
        ? '102'
        : ''
    let frame = 0
    const place = () => {
      const target = document.querySelector(targetSelector)
      if (!target) {
        ring.style.display = 'none'
        frame = requestAnimationFrame(place)
        return
      }
      const rect = target.getBoundingClientRect()
      if (
        rect.width <= 0 ||
        rect.height <= 0 ||
        rect.right < 0 ||
        rect.bottom < 0 ||
        rect.left > window.innerWidth ||
        rect.top > window.innerHeight
      ) {
        ring.style.display = 'none'
      } else {
        const pad = 8
        ring.style.display = 'block'
        ring.style.left = `${rect.left - pad}px`
        ring.style.top = `${rect.top - pad}px`
        ring.style.width = `${rect.width + pad * 2}px`
        ring.style.height = `${rect.height + pad * 2}px`
      }
      frame = requestAnimationFrame(place)
    }
    place()
    return () => cancelAnimationFrame(frame)
  }, [targetSelector])

  const skip = () => {
    setSkipped(true)
    setOnboardingDone(true)
  }

  const stepNumber = currentStep
    ? STEPS.findIndex((step) => step.key === currentStep.key) + 1
    : STEPS.length

  const namingPen =
    currentStep?.key === 'createPen' && editingPenId !== null
  const noHerdToRelease =
    currentStep?.key === 'grazing' &&
    !committedPens.some((pen) => pen.animals.length > 0)
  const instruction = namingPen
    ? '先给牛马圈起个名字'
    : noHerdToRelease
      ? '先点圈里的「+」添一头牛马'
      : animalMissing
        ? '先点「+」添一头还没吃饱的牛马'
        : currentStep?.instruction ?? ''
  const detail = namingPen
    ? '回车落名；没有名字就不会建圈。'
    : noHerdToRelease
      ? '放养需要至少一头牛马；添好并起名后，再点圈牌选「放出去吃草」。'
      : animalMissing
        ? '记得在档案里起个名字，它才会留下。'
        : currentStep?.detail ?? ''

  return (
    <>
      <div className="guide-ring" ref={ringRef} aria-hidden="true" />
      <AnimatePresence>
        {showCard && (
          <motion.aside
            className={`guide-card${completion ? ' is-complete' : ''}`}
            initial={{ opacity: 0, y: -12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 320, damping: 28 }}
            role="region"
            aria-label="新手引导"
          >
            {completion ? (
              <>
                <div className="guide-head">
                  <span className="guide-kicker">新手引导</span>
                  <span className="guide-count">完成</span>
                  <button
                    className="guide-skip"
                    type="button"
                    onClick={() => setCompletion(false)}
                  >
                    知道了
                  </button>
                </div>
                <p className="guide-instruction">
                  {STEPS.length} 步都学会了
                </p>
                <p className="guide-detail">
                  去牧场里放牛马吧。引导不会再来打扰你。
                </p>
              </>
            ) : (
              <>
                <div className="guide-head">
                  <span className="guide-kicker">新手引导</span>
                  <span className="guide-count">
                    第 {stepNumber} / {STEPS.length} 步
                  </span>
                  <button
                    className="guide-skip"
                    type="button"
                    onClick={skip}
                  >
                    跳过
                  </button>
                </div>
                <ol className="guide-track">
                  {STEPS.map((step) => {
                    const state = completed[step.key]
                      ? 'done'
                      : step.key === currentStep?.key
                        ? 'current'
                        : 'todo'
                    return (
                      <li
                        key={step.key}
                        data-state={state}
                        aria-current={state === 'current' ? 'step' : undefined}
                      >
                        <i aria-hidden="true">
                          {state === 'done'
                            ? '✓'
                            : STEPS.findIndex((item) => item.key === step.key) +
                              1}
                        </i>
                        <span>{step.label}</span>
                      </li>
                    )
                  })}
                </ol>
                <p className="guide-instruction">{instruction}</p>
                <p className="guide-detail">{detail}</p>
              </>
            )}
          </motion.aside>
        )}
      </AnimatePresence>
    </>
  )
}
