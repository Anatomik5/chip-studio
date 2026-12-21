import '@fontsource/ibm-plex-mono/latin-400.css'
import '@fontsource/ibm-plex-mono/latin-600.css'
import '@fontsource/ibm-plex-mono/cyrillic-400.css'
import '@fontsource/ibm-plex-mono/cyrillic-600.css'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource/ibm-plex-sans/cyrillic-400.css'
import '@fontsource/ibm-plex-sans/cyrillic-600.css'
import { Component, StrictMode, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './index.css'

/** Keeps the code reachable if drawing fails: the project lives in localStorage, not in React state alone. */
class ErrorBoundary extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {}
  static getDerivedStateFromError(error: Error) { return { error } }
  render() {
    if (!this.state.error) return this.props.children
    const restart = () => { try { const saved = JSON.parse(localStorage.getItem('chip-studio-project') ?? '{}'); localStorage.setItem('chip-studio-project', JSON.stringify({ ...saved, step: 'code' })) } catch { /* nothing to restore */ } location.reload() }
    return <main className="crash"><h1>Что-то сломалось · Something broke</h1><p>Код сохранён. · Your code is saved.</p><pre>{this.state.error.message}</pre><button className="primary" onClick={restart}>Вернуться к коду · Back to the code</button></main>
  }
}
createRoot(document.getElementById('root')!).render(<StrictMode><ErrorBoundary><App /></ErrorBoundary></StrictMode>)
