import {readPreference,writePreference} from './preferences'
import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { useLang } from './lang'

export type Theme = 'light' | 'dark'
const KEY = 'chip-studio-theme'

export function useTheme(): [Theme, (theme: Theme) => void] {
  const [theme, setTheme] = useState<Theme>(() => { const saved = readPreference(KEY); return saved === 'dark' || saved === 'light' ? saved : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light' })
  useEffect(() => { document.documentElement.dataset.theme = theme }, [theme])
  return [theme, next => { writePreference(KEY, next); setTheme(next) }]
}

/** The sun rolls across the switch and turns into a moon, while the new theme spreads from the button. */
export default function ThemeToggle({ theme, onChange }: { theme: Theme; onChange(theme: Theme): void }) {
  const { t } = useLang(), dark = theme === 'dark', next: Theme = dark ? 'light' : 'dark'
  const toggle = (event: React.MouseEvent<HTMLButtonElement>) => {
    const box = event.currentTarget.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2
    const apply = () => { flushSync(() => onChange(next)); document.documentElement.dataset.theme = next }
    if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) { apply(); return }
    const reach = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))
    void document.startViewTransition(apply).ready.then(() => document.documentElement.animate({ clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${reach}px at ${x}px ${y}px)`] }, { duration: 620, easing: 'cubic-bezier(.4,0,.2,1)', pseudoElement: '::view-transition-new(root)' })).catch(() => undefined)
  }
  return <button type="button" className="theme-toggle" role="switch" aria-checked={dark} aria-label={t('Тёмная тема', 'Dark theme')} title={dark ? t('Светлая тема', 'Light theme') : t('Тёмная тема', 'Dark theme')} onClick={toggle}>
    <svg viewBox="0 0 56 28" aria-hidden="true">
      <defs><mask id="moon-cut"><rect x="-14" y="-14" width="28" height="28" fill="#fff" /><circle className="moon-cut" r="8" fill="#000" /></mask></defs>
      <rect className="sky" width="56" height="28" rx="14" />
      <g className="stars"><circle cx="12" cy="8" r="1.2" /><circle cx="20" cy="15" r=".9" /><circle cx="10" cy="19" r=".8" /><circle cx="25" cy="7" r=".8" /></g>
      <g className="cloud"><circle cx="40" cy="19" r="4" /><circle cx="45" cy="17" r="5" /><rect x="36" y="18" width="15" height="5" rx="2.5" /></g>
      <g className="orb"><g className="rays">{Array.from({ length: 8 }, (_, i) => <rect key={i} x="-.9" y="-11.5" width="1.8" height="3.2" rx=".9" transform={`rotate(${i * 45})`} />)}</g><g mask="url(#moon-cut)"><circle className="disc" r="6.6" /></g></g>
    </svg>
  </button>
}
