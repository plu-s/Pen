import { createRoot } from 'react-dom/client'
import App from './App'
import { ErrorBoundary } from './ui/ErrorBoundary'
import './styles.css'

const container = document.getElementById('root')
if (!container) throw new Error('Pen: #root element is missing')

createRoot(container).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
)
