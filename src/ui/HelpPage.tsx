import { AnimatePresence, motion } from 'framer-motion'
import { useFieldStore } from '../state/store'
import {
  GUIDE_STEPS,
  HELP_ACTIONS,
  HELP_FACTS,
  HELP_TIPS,
} from './guideContent'

const SECTIONS = [
  { id: 'help-start', label: '上手' },
  { id: 'help-things', label: '牧场' },
  { id: 'help-actions', label: '操作' },
  { id: 'help-notes', label: '贴士' },
]

export function HelpPage() {
  const helpOpen = useFieldStore((state) => state.helpOpen)
  const closeHelp = useFieldStore((state) => state.closeHelp)

  const jumpTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({
      block: 'start',
      behavior: 'smooth',
    })
  }

  return (
    <AnimatePresence>
      {helpOpen && (
        <motion.div
          className="overlay help-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) closeHelp()
          }}
        >
          <motion.div
            className="help-page"
            role="dialog"
            aria-modal="true"
            aria-label="牛马圈使用指南"
            initial={{ opacity: 0, y: 18, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.99 }}
            transition={{ type: 'spring', stiffness: 360, damping: 32 }}
          >
            <header className="help-head">
              <div className="help-title">
                <span className="help-kicker">牛马圈</span>
                <h2>使用指南</h2>
              </div>
              <nav className="help-toc" aria-label="指南目录">
                {SECTIONS.map((section) => (
                  <button
                    key={section.id}
                    type="button"
                    onClick={() => jumpTo(section.id)}
                  >
                    {section.label}
                  </button>
                ))}
              </nav>
              <button
                type="button"
                className="help-close"
                onClick={closeHelp}
                aria-label="关闭使用指南"
              >
                ×
              </button>
            </header>

            <div className="help-body">
              <section id="help-start" className="help-section">
                <h3>五分钟上手</h3>
                <ol className="help-steps">
                  {GUIDE_STEPS.map((step, index) => (
                    <li key={step.key}>
                      <span className="help-step-no" aria-hidden="true">
                        {index + 1}
                      </span>
                      <div>
                        <strong>{step.label}</strong>
                        <p>
                          {step.instruction}
                          <span>{step.detail}</span>
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
              </section>

              <section id="help-things" className="help-section">
                <h3>牧场上的几样东西</h3>
                <dl className="help-facts">
                  {HELP_FACTS.map((fact) => (
                    <div key={fact.name}>
                      <dt>{fact.name}</dt>
                      <dd>{fact.text}</dd>
                    </div>
                  ))}
                </dl>
              </section>

              <section id="help-actions" className="help-section">
                <h3>常用操作</h3>
                <table className="help-actions">
                  <tbody>
                    {HELP_ACTIONS.map((row) => (
                      <tr key={row.action}>
                        <td>{row.action}</td>
                        <td>{row.result}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>

              <section id="help-notes" className="help-section">
                <h3>声音与小贴士</h3>
                <p className="help-note">
                  声音开关在右上角设置里：牧场里的风声、翻纸、木牌与牛马叫声，以及屏幕牛马的冒泡声，都可一键静音，选择会被记住；牧场窗口最小化后会自动静音，但屏幕牛马仍按这个开关的状态偶尔出声。
                </p>
                <ul className="help-tips">
                  {HELP_TIPS.map((tip) => (
                    <li key={tip}>{tip}</li>
                  ))}
                </ul>
              </section>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
