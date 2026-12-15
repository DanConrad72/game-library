import { useMemo, useState, type RefObject } from 'react'
import type { Game, RunningGame, Store } from '../../../shared/types'
import GameCard from './GameCard'

export type Filter = 'all' | 'installed' | 'notInstalled' | 'favorites' | 'recent'
type Sort = 'az' | 'recent' | 'playtime'

export const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'installed', label: 'Installed' },
  { id: 'notInstalled', label: 'Not installed' },
  { id: 'favorites', label: 'Favorites' },
  { id: 'recent', label: 'Recently played' }
]
const SORTS: { id: Sort; label: string }[] = [
  { id: 'az', label: 'A–Z (installed first)' },
  { id: 'recent', label: 'Recently played' },
  { id: 'playtime', label: 'Most played' }
]
const STORES: { id: Store | 'any'; label: string }[] = [
  { id: 'any', label: 'All stores' },
  { id: 'steam', label: 'Steam' },
  { id: 'epic', label: 'Epic Games' },
  { id: 'custom', label: 'Added by me' }
]

function matchesFilter(g: Game, f: Filter): boolean {
  if (f === 'installed') return g.installed
  if (f === 'notInstalled') return !g.installed
  if (f === 'favorites') return g.favorite
  if (f === 'recent') return !!g.lastPlayed
  return true
}

const matchesStore = (g: Game, s: Store | 'any'): boolean => s === 'any' || g.store === s

interface Props {
  games: Game[]
  filter: Filter
  onFilter: (f: Filter) => void
  onOpen: (id: string) => void
  onFocusGame: (id: string) => void
  onAdd: () => void
  onRefresh: () => void
  refreshing: boolean
  loaded: boolean
  warnings: string[]
  onOpenSettings: () => void
  searchRef: RefObject<HTMLInputElement>
  running: RunningGame[]
}

export default function Library(p: Props): JSX.Element {
  const [store, setStore] = useState<Store | 'any'>('any')
  const [sort, setSort] = useState<Sort>('az')
  const [search, setSearch] = useState('')

  // Filter counts follow the selected store; store counts follow the selected filter.
  const counts = useMemo(() => {
    const inStore = p.games.filter((x) => matchesStore(x, store))
    const inFilter = p.games.filter((x) => matchesFilter(x, p.filter))
    return {
      byFilter: Object.fromEntries(FILTERS.map((f) => [f.id, inStore.filter((x) => matchesFilter(x, f.id)).length])) as Record<Filter, number>,
      byStore: Object.fromEntries(STORES.map((s) => [s.id, inFilter.filter((x) => matchesStore(x, s.id)).length])) as Record<Store | 'any', number>
    }
  }, [p.games, p.filter, store])

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()
    let list = p.games.filter((g) => matchesStore(g, store) && matchesFilter(g, p.filter) && (!q || g.title.toLowerCase().includes(q)))
    const s = p.filter === 'recent' ? 'recent' : sort
    if (s === 'recent') list = [...list].sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0))
    if (s === 'playtime') list = [...list].sort((a, b) => (b.playtimeMinutes ?? 0) - (a.playtimeMinutes ?? 0))
    if (s === 'az') list = [...list].sort((a, b) => Number(b.installed) - Number(a.installed))
    return list
  }, [p.games, p.filter, store, sort, search])

  const accountsMissing = p.warnings.filter((w) => w === 'steam-key-missing' || w === 'epic-signed-out')
  const errors = p.warnings.filter((w) => w !== 'steam-key-missing' && w !== 'epic-signed-out')

  return (
    <div className="library">
      <div className="lib-head">
        <h1>
          Game Library <span className="lib-count">{visible.length}</span>
        </h1>
        <div className="lib-tools">
          <div className="search-wrap">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="10.5" cy="10.5" r="6.5" />
              <path d="M15.5 15.5 21 21" />
            </svg>
            <input ref={p.searchRef} className="search" placeholder={`Search ${p.games.length} games`} value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          {/* A button that cycles, not a dropdown: Windows' dropdown menus can't be driven with a controller. */}
          <button
            className="btn-pill sort-btn"
            disabled={p.filter === 'recent'}
            onClick={() => setSort(SORTS[(SORTS.findIndex((s) => s.id === sort) + 1) % SORTS.length].id)}
            title="Change the order"
          >
            <span className="sort-label">Sort</span> {p.filter === 'recent' ? 'Recently played' : SORTS.find((s) => s.id === sort)?.label}
          </button>
          <button className="btn-pill" onClick={p.onAdd}>
            + Add game
          </button>
          <button className="btn-pill" onClick={p.onRefresh} disabled={p.refreshing}>
            {p.refreshing ? <span className="spinner" /> : '↻'} {p.refreshing ? 'Refreshing' : 'Refresh'}
          </button>
        </div>
      </div>

      <div className="chips">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            className={`chip ${p.filter === f.id ? 'active' : ''}`}
            onClick={() => {
              p.onFilter(f.id)
              setStore('any') // a filter shows everything in it; pick a store after to narrow down
            }}
          >
            {f.label} <span className="chip-count">{counts.byFilter[f.id]}</span>
          </button>
        ))}
        <span className="chips-sep" />
        {STORES.map((s) => (
          <button key={s.id} className={`chip chip-store ${store === s.id ? 'active' : ''}`} onClick={() => setStore(s.id)}>
            {s.id !== 'any' && <span className={`dot dot-${s.id}`} />}
            {s.label} <span className="chip-count">{counts.byStore[s.id]}</span>
          </button>
        ))}
      </div>

      {accountsMissing.length > 0 && (
        <div className="banner">
          <div>
            <strong>See games you own but haven't installed.</strong> {accountsMissing.includes('steam-key-missing') && 'Add a Steam Web API key'}
            {accountsMissing.length === 2 && ' and '}
            {accountsMissing.includes('epic-signed-out') && 'sign in to Epic Games'} in Settings.
          </div>
          <button className="btn-pill" onClick={p.onOpenSettings}>
            Open Settings
          </button>
        </div>
      )}
      {errors.map((w) => (
        <div key={w} className="banner banner-error">
          {w}
        </div>
      ))}

      {p.loaded && visible.length === 0 ? (
        <div className="empty">
          {p.games.length === 0
            ? p.refreshing
              ? 'Scanning Steam and Epic Games…'
              : 'No games found yet. Press Refresh, or connect your accounts in Settings.'
            : 'No games match this filter.'}
        </div>
      ) : (
        <div className="grid">
          {visible.map((g, i) => (
            <GameCard key={g.id} game={g} onOpen={p.onOpen} onFocusGame={p.onFocusGame} first={i === 0} running={p.running.some((r) => r.id === g.id)} />
          ))}
        </div>
      )}
    </div>
  )
}
