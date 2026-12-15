import { useEffect, useState } from 'react'
import type { Game } from '../../../shared/types'
import { soundsEnabled, setSoundsEnabled, uiSound } from '../sounds'

export type View = 'home' | 'library' | 'controller' | 'settings'

interface Props {
  view: View
  onView: (v: View) => void
  onSearch: () => void
  padConnected: boolean
  padName: string
  /** A game that's running right now (shown as a pill). */
  nowPlaying: Game | null
  onNowPlaying: (g: Game) => void
}

const Icon = {
  search: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="M15.5 15.5 21 21" />
    </svg>
  ),
  pad: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7 7h10a5 5 0 0 1 4.8 6.4l-1.2 4.1a2.2 2.2 0 0 1-3.8.8L14.6 16H9.4l-2.2 2.3a2.2 2.2 0 0 1-3.8-.8l-1.2-4.1A5 5 0 0 1 7 7Z" />
      <path d="M7.5 10.5v3M6 12h3" />
      <circle cx="16" cy="11" r=".6" />
      <circle cx="17.5" cy="13" r=".6" />
    </svg>
  ),
  gear: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
    </svg>
  ),
  soundOn: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
      <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />
    </svg>
  ),
  soundOff: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
      <path d="m16 9.5 5 5M21 9.5l-5 5" />
    </svg>
  )
}

function useClock(): string {
  const fmt = (): string => new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  const [time, setTime] = useState(fmt)
  useEffect(() => {
    const id = setInterval(() => setTime(fmt()), 15_000)
    return () => clearInterval(id)
  }, [])
  return time
}

export default function TopBar(p: Props): JSX.Element {
  const time = useClock()
  const [sounds, setSounds] = useState(soundsEnabled)
  const tab = (v: View, label: string): JSX.Element => (
    <button className={`tab ${p.view === v ? 'active' : ''}`} onClick={() => p.onView(v)}>
      {label}
    </button>
  )
  return (
    <header className="topbar">
      <nav className="tabs">
        {tab('home', 'Home')}
        {tab('library', 'Library')}
      </nav>
      <div className="topbar-right">
        {p.nowPlaying && (
          <button className="now-playing" onClick={() => p.onNowPlaying(p.nowPlaying!)} title="Running now — switch to it or close it from Home">
            <span className="live-dot" />
            <span className="now-playing-label">Playing</span>
            <span className="now-playing-title">{p.nowPlaying.title}</span>
          </button>
        )}
        <button className="icon-btn" onClick={p.onSearch} title="Search your games">
          {Icon.search}
        </button>
        <button
          className={`icon-btn ${p.view === 'controller' ? 'active' : ''}`}
          onClick={() => p.onView('controller')}
          title={p.padConnected ? `${p.padName} connected — controller settings` : 'No controller — controller settings'}
        >
          {Icon.pad}
          <span className={`status-dot ${p.padConnected ? 'on' : ''}`} />
        </button>
        <button className={`icon-btn ${p.view === 'settings' ? 'active' : ''}`} onClick={() => p.onView('settings')} title="Settings">
          {Icon.gear}
        </button>
        <button
          className="icon-btn"
          onClick={() => {
            setSoundsEnabled(!sounds)
            setSounds(!sounds)
            if (!sounds) uiSound('select')
          }}
          title={sounds ? 'Interface sounds on' : 'Interface sounds off'}
        >
          {sounds ? Icon.soundOn : Icon.soundOff}
        </button>
        <div className="clock">{time}</div>
      </div>
    </header>
  )
}
