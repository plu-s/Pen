import { useEffect, useRef, useState } from 'react'

/**
 * Critically damped-ish spring for values that drive SVG geometry
 * (pen radius while a pen grows or shrinks).
 */
export function useAnimatedNumber(
  target: number,
  stiffness = 140,
  damping = 22,
): number {
  const [value, setValue] = useState(target)
  const valueRef = useRef(target)
  const velocityRef = useRef(0)

  useEffect(() => {
    let frame = 0
    let last = performance.now()

    const tick = (now: number) => {
      const dt = Math.min(0.04, (now - last) / 1000)
      last = now
      const current = valueRef.current
      const force = (target - current) * stiffness
      velocityRef.current = (velocityRef.current + force * dt) * Math.exp(
        -damping * dt,
      )
      valueRef.current = current + velocityRef.current * dt

      if (
        Math.abs(target - valueRef.current) < 0.25 &&
        Math.abs(velocityRef.current) < 1
      ) {
        valueRef.current = target
        velocityRef.current = 0
        setValue(target)
        return
      }
      setValue(valueRef.current)
      frame = requestAnimationFrame(tick)
    }

    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [target, stiffness, damping])

  return value
}
