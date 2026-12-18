import { useEffect, useMemo, useRef, useState } from 'react'
import type { FreeGame, Game, RunningGame, WeekStats } from '../../../shared/types'
import { STORE_NAME, formatBytes, formatPlaytime, relativeDay, titleHue } from '../art'

interface Props {
  games: Game[]
  running: RunningGame[]
  week?: WeekStats
  freeGames: FreeGame[] | null
  selectedId: string | null
  onSelect: (id: string) => void
  onPlay: (g: Game) => void
  onSwitchTo: (g: Game) => void
  onCloseGame: (g: Game) => void
  onFavorite: (g: Game) => void
  onDetails: (g: Game) => void
  onOpenLibrary: () => void
  onOpenSettings: () => void
  onAddGame: () => void
  loaded: boolean
  refreshing: boolean
  accountsMissing: boolean
}

const ROW_SIZE = 16
const TILE_STEP = 112 // tile width + gap, for scrolling the row

/**
 * The games on the home row — installed games only (games you don't have stay in the Library):
 * running first, then recently played, favorites, and the rest A–Z.
 */
export function homeRow(games: Game[], running: RunningGame[] = []): Game[] {
  const isRunning = new Set(running.map((r) => r.id))
  const byTitle = (a: Game, b: Game): number => a.title.localeCompare(b.title)
  const now = games.filter((g) => isRunning.has(g.id))
  const others = games.filter((g) => !isRunning.has(g.id) && g.installed)
  const recent = others.filter((g) => g.lastPlayed).sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0))
  const fav = others.filter((g) => !g.lastPlayed && g.favorite).sort(byTitle)
  const rest = others.filter((g) => !g.lastPlayed && !g.favorite).sort(byTitle)
  return [...now, ...recent, ...fav, ...rest].slice(0, ROW_SIZE)
}

/** Square tile art: the cover, cropped to fill. */
function TileArt({ game }: { game: Game }): JSX.Element {
  const [i, setI] = useState(0)
  useEffect(() => setI(0), [game.id])
  const src = game.covers[i]
  if (!src) {
    const hue = titleHue(game.title)
    return (
      <div className="tile-fallback" style={{ background: `linear-gradient(150deg, hsl(${hue} 50% 34%), hsl(${(hue + 50) % 360} 55% 14%))` }}>
        {game.title.slice(0, 2)}
      </div>
    )
  }
  return <img src={src} alt="" draggable={false} loading="lazy" onError={() => setI((n) => n + 1)} />
}

/** Re-renders every 30 s (for "playing for 34 min"). */
function useTick(): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [])
  return now
}

const minutesText = (min: number): string => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60 ? `${min % 60} min` : ''}`.trim())

const DAY_NAMES = (): string[] => {
  const out: string[] = []
  for (let i = 6; i >= 0; i--) out.push(new Date(Date.now() - i * 86_400_000).toLocaleDateString(undefined, { weekday: 'short' }))
  return out
}

function freeWhen(f: FreeGame): string {
  const d = (ms: number): string => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  return f.upcoming ? `Free ${d(f.start)} – ${d(f.end)}` : `Free until ${d(f.end)}`
}

export default function Home(p: Props): JSX.Element {
  const row = useMemo(() => homeRow(p.games, p.running), [p.games, p.running])
  const selected = row.find((g) => g.id === p.selectedId) ?? row[0] ?? null
  const [focusIdx, setFocusIdx] = useState(0)
  const playRef = useRef<HTMLButtonElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const now = useTick()
  const runningIds = useMemo(() => new Map(p.running.map((r) => [r.id, r.since])), [p.running])
  const ownedNamespaces = useMemo(() => new Set(p.games.filter((g) => g.epic).map((g) => g.epic!.namespace)), [p.games])

  useEffect(() => {
    if (!p.selectedId && row[0]) p.onSelect(row[0].id)
  }, [row, p.selectedId])

  useEffect(() => {
    const i = row.findIndex((g) => g.id === selected?.id)
    if (i >= 0) setFocusIdx(i)
  }, [selected?.id, row])

  if ((!row.length || !selected) && p.games.length) {
    // You own games, but none are installed: Home only shows installed games.
    return (
      <div className="home-empty">
        <h1>No games installed</h1>
        <p>Home shows the games on this PC. Install one from your Library, or add any program yourself.</p>
        <div className="hero-actions">
          <button className="btn-play" data-nav-start onClick={p.onOpenLibrary}>
            Open Library
          </button>
          <button className="btn-pill" onClick={p.onAddGame}>
            Add a game
          </button>
        </div>
      </div>
    )
  }

  if (!row.length || !selected) {
    return (
      <div className="home-empty">
        <h1>{p.loaded && !p.refreshing ? 'Your library is empty' : 'Finding your games…'}</h1>
        <p>Connect Steam and Epic Games in Settings, or add any program yourself.</p>
        <div className="hero-actions">
          <button className="btn-play" data-nav-start onClick={p.onOpenSettings}>
            Open Settings
          </button>
          <button className="btn-pill" onClick={p.onAddGame}>
            Add a game
          </button>
        </div>
      </div>
    )
  }

  const g = selected
  const since = runningIds.get(g.id)
  const isRunning = since !== undefined
  const offset = Math.max(0, focusIdx - 1) * TILE_STEP
  const scrollTop = (): void => scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  const meta = isRunning
    ? [`Playing now · ${minutesText(Math.max(0, Math.floor((now - since) / 60_000)))}`, formatPlaytime(g.playtimeMinutes) && `${formatPlaytime(g.playtimeMinutes)} in total`]
    : [
        g.installed ? 'Installed' : 'Not installed',
        formatPlaytime(g.playtimeMinutes) && `${formatPlaytime(g.playtimeMinutes)} played`,
        relativeDay(g.lastPlayed) && `Last played ${relativeDay(g.lastPlayed)!.toLowerCase()}`,
        formatBytes(g.sizeBytes)
      ]

  const playSource = g.store === 'steam' ? 'From Steam' : g.trackedMinutes ? 'Tracked by Game Library' : 'Tracked from your next session'
  const cards: { label: string; value: string; sub?: string }[] = [
    { label: 'Time played', value: formatPlaytime(g.playtimeMinutes) ?? 'Not yet', sub: g.weekMinutes ? `${minutesText(g.weekMinutes)} this week` : playSource },
    { label: 'Last played', value: isRunning ? 'Now' : relativeDay(g.lastPlayed) ?? 'Never', sub: g.lastPlayed && !isRunning ? new Date(g.lastPlayed).toLocaleDateString() : undefined },
    { label: g.installed ? 'Size on disk' : 'Status', value: g.installed ? formatBytes(g.sizeBytes) ?? 'Installed' : 'Not installed', sub: g.installed ? undefined : 'Press Install to download' },
    {
      label: 'Controller',
      value: g.store === 'epic' ? (g.ds4Windows ? 'PS4 support on' : 'Standard') : g.store === 'steam' ? 'Steam Input' : 'Standard',
      sub: g.store === 'epic' ? 'Change in game options' : undefined
    }
  ]

  const week = p.week
  const maxDay = Math.max(30, ...(week?.days ?? [0]))
  const topGame = week?.topGameId ? p.games.find((x) => x.id === week.topGameId) : undefined
  const dayNames = DAY_NAMES()

  return (
    <div className="home" ref={scrollRef}>
      {/* Anything up here getting focus brings Home back to the top, so the game tiles stay in view. */}
      <div className="home-top" onFocus={scrollTop}>
        <div className="tiles" data-nav-row data-nav-noscroll data-nav-down=".hero-actions .btn-play">
          <div className="tiles-track" style={{ transform: `translateX(${-offset}px)` }}>
            {row.map((game, i) => {
              const isSel = game.id === g.id
              return (
                <div key={game.id} className={`tile-slot ${isSel ? 'sel' : ''}`}>
                  <button
                    className={`tile ${isSel ? 'tile-sel' : ''} ${game.installed ? '' : 'tile-off'}`}
                    data-nav-current={isSel ? '' : undefined}
                    data-nav-start={isSel ? '' : undefined}
                    onFocus={() => {
                      setFocusIdx(i)
                      p.onSelect(game.id)
                      scrollTop()
                    }}
                    onClick={(e) => {
                      // Enter or the controller's ✕ (no mouse: detail is 0) plays the highlighted game right away
                      // (or switches to it if it's running). A mouse click only selects it; double-click plays.
                      if (e.detail === 0) p.onPlay(game)
                      else p.onSelect(game.id)
                    }}
                    onDoubleClick={() => p.onPlay(game)}
                    title={game.title}
                  >
                    <TileArt game={game} />
                    {runningIds.has(game.id) && <span className="tile-live">● Playing</span>}
                  </button>
                  <span className="tile-name">{game.title}</span>
                </div>
              )
            })}
            <div className="tile-slot">
              <button
                className="tile tile-all"
                onFocus={() => {
                  setFocusIdx(row.length)
                  scrollTop()
                }}
                onClick={p.onOpenLibrary}
                title="All games"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
                  <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" />
                  <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
                  <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" />
                </svg>
              </button>
              <span className="tile-name tile-name-all">Game Library · {p.games.length}</span>
            </div>
          </div>
        </div>

        <section className="hero-info" key={g.id}>
          <div className="hero-tags">
            {isRunning && <span className="store-chip live">● Playing now</span>}
            <span className={`store-chip store-${g.store}`}>{STORE_NAME[g.store]}</span>
            {g.favorite && <span className="store-chip fav">★ Favorite</span>}
          </div>
          <h1 className="hero-title">{g.title}</h1>
          <div className="hero-meta">{meta.filter(Boolean).join('  ·  ')}</div>
          <div className="hero-actions">
            {isRunning ? (
              <>
                <button ref={playRef} className="btn-play" onClick={() => p.onSwitchTo(g)}>
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M4 12h12M11 6l6 6-6 6M20 5v14" />
                  </svg>
                  Switch to game
                </button>
                <button className="btn-pill btn-close-game" onClick={() => p.onCloseGame(g)}>
                  ✕ Close game
                </button>
              </>
            ) : (
              <button ref={playRef} className="btn-play" onClick={() => p.onPlay(g)}>
                {g.installed ? (
                  <>
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M8 5.5v13l10.5-6.5z" />
                    </svg>
                    Play
                  </>
                ) : (
                  <>
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M12 4v11M7 10.5l5 5 5-5M5 19.5h14" />
                    </svg>
                    Install
                  </>
                )}
              </button>
            )}
            <button className={`btn-round ${g.favorite ? 'on' : ''}`} onClick={() => p.onFavorite(g)} title={g.favorite ? 'Remove from favorites' : 'Add to favorites'}>
              {g.favorite ? '★' : '☆'}
            </button>
            <button className="btn-round" onClick={() => p.onDetails(g)} title="Game options">
              ⋯
            </button>
          </div>
        </section>

        <section className="hero-cards">
          {cards.map((c) => (
            <div key={c.label} className="info-card">
              <div className="info-label">{c.label}</div>
              <div className="info-value">{c.value}</div>
              {c.sub && <div className="info-sub">{c.sub}</div>}
            </div>
          ))}
          {p.accountsMissing && (
            <button className="info-card info-card-action" onClick={p.onOpenSettings}>
              <div className="info-label">Tip</div>
              <div className="info-value">See all your games</div>
              <div className="info-sub">Connect Steam / Epic in Settings →</div>
            </button>
          )}
        </section>
        <div className="more-hint" aria-hidden="true">
          ▾ Your week · Free on Epic
        </div>
      </div>

      <section className="home-section">
        <h2>Your week</h2>
        <div className="week">
          <button className="week-card" onClick={() => topGame && p.onSelect(topGame.id)}>
            <div className="info-label">Played in the last 7 days</div>
            <div className="week-total">{week && week.minutes ? minutesText(week.minutes) : '0 min'}</div>
            <div className="info-sub">
              {week && week.sessions
                ? `${week.sessions} session${week.sessions === 1 ? '' : 's'}${topGame ? ` · most played: ${topGame.title}` : ''}`
                : 'Start a game and Game Library keeps track of your play time — for every store.'}
            </div>
          </button>
          <div className="week-chart" aria-label="Minutes played per day">
            {(week?.days ?? [0, 0, 0, 0, 0, 0, 0]).map((m, i) => (
              <div key={i} className="week-day">
                <div className="week-bar-wrap">
                  <div className={`week-bar ${i === 6 ? 'today' : ''}`} style={{ height: `${Math.max(3, (m / maxDay) * 100)}%` }} title={minutesText(m)} />
                </div>
                <span>{i === 6 ? 'Today' : dayNames[i]}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="home-section">
        <h2>
          Free on Epic Games
          <span className="section-sub">Claim them on Epic's store and they're yours to keep</span>
        </h2>
        {p.freeGames === null ? (
          <div className="info-sub">Checking this week's free games…</div>
        ) : p.freeGames.length === 0 ? (
          <div className="info-sub">Couldn't load Epic's free games right now.</div>
        ) : (
          <div className="free-row">
            {p.freeGames.map((f) => {
              const owned = ownedNamespaces.has(f.namespace)
              return (
                <button key={f.id} className={`free-card ${f.upcoming ? 'upcoming' : ''}`} onClick={() => window.api.openExternal(f.url)} title={`Open ${f.title} on the Epic Games Store`}>
                  <div className="free-art">
                    {f.image ? <img src={f.image} alt="" loading="lazy" draggable={false} /> : <div className="tile-fallback">{f.title.slice(0, 2)}</div>}
                    <span className={`free-badge ${f.upcoming ? 'soon' : ''}`}>{f.upcoming ? 'Coming soon' : 'Free now'}</span>
                    {owned && <span className="free-owned">✓ In your library</span>}
                  </div>
                  <div className="free-title">{f.title}</div>
                  <div className="info-sub">{freeWhen(f)}</div>
                </button>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}
