import { useEffect } from 'react'
import { World } from './world/World'
import { useFieldStore } from './state/store'

export default function App() {
  const relayout = useFieldStore((state) => state.relayout)

  useEffect(() => {
    relayout()
  }, [relayout])

  return (
    <div className="app">
      <World />
    </div>
  )
}
