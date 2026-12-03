import { createRoot } from 'react-dom/client'
import { OverlayApp } from './OverlayApp'
import '../styles.css'
import './overlay.css'

const container = document.getElementById('root')
if (!container) throw new Error('Pen overlay: #root element is missing')

createRoot(container).render(<OverlayApp />)
