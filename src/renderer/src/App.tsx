import { useCallback, useEffect, useRef, useState } from 'react'
import type { ControllerFixResult, FreeGame, Game, LaunchStatus, LibraryData, RunningGame } from '../../shared/types'
import ConfirmDialog, { type Confirm } from './components/ConfirmDialog'
import ControllerView from './components/ControllerView'
import GameDetail from './components/GameDetail'
import HeroBackdrop from './components/HeroBackdrop'
import Home, { homeRow } from './components/Home'
import Library, { type Filter } from './components/Library'
import SettingsPage from './components/SettingsPage'
import TopBar, { type View } from './components/TopBar'
import { focusCurrentInRow, focusPage, padKind, useGamepadNav } from './gamepad'
import { uiSound } from './sounds'

export interface Toast {
  text: string
  kind: 'ok' | 'error'
}

const EMPTY: LibraryData = { games: [], lastSync: null, warnings: [] }
const VIEWS: View[] = ['home', 'library', 'controller', 'settings']

export default function App(): JSX.Element {
  const [library, setLibrary] = useState<LibraryData>(EMPTY)
  const [loaded, setLoaded] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [view, setView] = useState<View>(() => {
    const fromUrl = location.hash.slice(1) as View
    return VIEWS.includes(fromUrl) ? fromUrl : 'home'
  })
  const [filter, setFilter] = useState<Filter>('all')
  /** The game shown on the home screen / behind the page. */
  const [focusId, setFocusId] = useState<string | null>(null)
  /** The game whose options page is open. */
  const [detailId, setDetailId] = useState<string | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  /** A game on its way after Play: stays on screen until its window is up. */
  const [launchStatus, setLaunchStatus] = useState<LaunchStatus | null>(null)
  const [running, setRunning] = useState<RunningGame[]>([])
  const [freeGames, setFreeGames] = useState<FreeGame[] | null>(null)
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  const notify = useCallback((text: string, kind: Toast['kind'] = 'ok') => setToast({ text, kind }), [])
  useEffect(() => window.api.onNotice(notify), [notify])
  // A cleared status only clears its own game's message.
  useEffect(() => window.api.onLaunchStatus((s) => setLaunchStatus((cur) => (s.text ? s : cur?.id === s.id ? null : cur))), [])
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 5000)
    return () => clearTimeout(t)
  }, [toast])

  const refresh = useCallback(async () => {
    setRefreshing(true)
    try {
      setLibrary(await window.api.refreshLibrary())
    } catch (e) {
      notify(`Refresh failed: ${(e as Error).message}`, 'error')
    } finally {
      setRefreshing(false)
    }
  }, [notify])

  useEffect(() => {
    window.api.getLibrary().then((lib) => {
      setLibrary(lib)
      setLoaded(true)
      if (!lib.lastSync || Date.now() - lib.lastSync > 10 * 60_000) refresh()
    })
  }, [refresh])

  // Running games, and play time as sessions are recorded.
  useEffect(() => {
    window.api.getRunning().then(setRunning)
    const offRunning = window.api.onRunningChanged(setRunning)
    const offLibrary = window.api.onLibraryChanged(async () => setLibrary(await window.api.getLibrary()))
    return () => {
      offRunning()
      offLibrary()
    }
  }, [])

  // Epic's free games (checked hourly).
  useEffect(() => {
    const load = (): void => {
      window.api.getFreeGames().then(setFreeGames, () => setFreeGames((prev) => prev ?? []))
    }
    load()
    const id = setInterval(load, 60 * 60_000)
    return () => clearInterval(id)
  }, [])

  // Start with the first game selected, ready for the controller.
  useEffect(() => {
    if (loaded) requestAnimationFrame(() => requestAnimationFrame(() => focusPage()))
  }, [loaded])

  const go = useCallback((v: View) => {
    setView(v)
    // Put the controller/keyboard focus on the new page once it's drawn.
    requestAnimationFrame(() => requestAnimationFrame(() => focusPage()))
  }, [])

  // Back from a game: show the home screen with the game you just played selected.
  useEffect(
    () =>
      window.api.onReturnHome(() => {
        setDetailId(null)
        setConfirm(null)
        go('home')
      }),
    [go]
  )

  const pads = useGamepadNav({
    onBack: () => {
      if (confirm) setConfirm(null)
      else if (detailId) setDetailId(null)
      else if (view !== 'home') go('home')
      else focusCurrentInRow() // on Home, ○ jumps back up to the selected game
    },
    onPrevTab: () => !detailId && go(VIEWS[(VIEWS.indexOf(view) - 1 + VIEWS.length) % VIEWS.length]),
    onNextTab: () => !detailId && go(VIEWS[(VIEWS.indexOf(view) + 1) % VIEWS.length])
  })

  const focusGame = library.games.find((g) => g.id === focusId) ?? homeRow(library.games, running)[0] ?? null
  const detail = library.games.find((g) => g.id === detailId) ?? null

  const isRunning = (g: Game): boolean => running.some((r) => r.id === g.id)

  async function switchTo(g: Game): Promise<void> {
    const r = await window.api.focusGame(g.id)
    if (!r.ok) notify(r.message ?? 'Couldn’t switch to the game', 'error')
  }

  /** Asks before closing; offers to force it if the game ignores the request. */
  function closeGame(g: Game): void {
    setConfirm({
      title: `Close ${g.title}?`,
      message: 'The game is asked to close normally, like pressing its quit button. Save your progress first if the game doesn’t save automatically.',
      confirmLabel: 'Close game',
      danger: true,
      onConfirm: async () => {
        setConfirm(null)
        notify(`Closing ${g.title}…`)
        const r = await window.api.closeGame(g.id, false)
        if (r.ok) return notify(r.message ?? 'Game closed.')
        if (!r.needsForce) return notify(r.message ?? 'Couldn’t close the game.', 'error')
        setConfirm({
          title: `${g.title} didn’t close`,
          message: `${r.message} Force it to close? Anything not saved will be lost.`,
          confirmLabel: 'Force close',
          danger: true,
          onConfirm: async () => {
            setConfirm(null)
            const f = await window.api.closeGame(g.id, true)
            notify(f.message ?? (f.ok ? 'Game closed.' : 'Couldn’t close the game.'), f.ok ? 'ok' : 'error')
          }
        })
      }
    })
  }

  async function play(g: Game): Promise<void> {
    uiSound('select')
    if (g.installed && isRunning(g)) return switchTo(g) // already running: don't start a second copy
    const r = g.installed ? await window.api.launch(g.id) : await window.api.install(g.id)
    notify(r.message ?? (r.ok ? 'Done' : 'Something went wrong'), r.ok ? 'ok' : 'error')
    if (r.ok) setLibrary(await window.api.getLibrary())
  }

  async function removeSteamShortcut(g: Game): Promise<ControllerFixResult> {
    let r = await window.api.setControllerFix(g.id, false, false)
    if (!r.ok && r.needsSteamRestart) {
      if (!window.confirm(`${r.message}\n\nClose and reopen Steam now?`)) return r
      notify('Restarting Steam…')
      r = await window.api.setControllerFix(g.id, false, true)
    }
    notify(r.message, r.ok ? 'ok' : 'error')
    if (r.ok) setLibrary(await window.api.getLibrary())
    return r
  }

  const accountsMissing = library.warnings.some((w) => w === 'steam-key-missing' || w === 'epic-signed-out')
  const pad = pads[0]
  const padName = pad ? (padKind(pad.id) === 'playstation' ? 'PlayStation controller' : padKind(pad.id) === 'xbox' ? 'Xbox controller' : 'Controller') : ''

  return (
    <div className={`app view-${view}`}>
      <HeroBackdrop game={focusGame} dim={view !== 'home'} />
      <TopBar
        view={view}
        onView={go}
        nowPlaying={running.map((r) => library.games.find((g) => g.id === r.id)).find((g): g is Game => !!g) ?? null}
        onNowPlaying={(g) => {
          setFocusId(g.id)
          go('home')
        }}
        onSearch={() => {
          setView('library')
          requestAnimationFrame(() => searchRef.current?.focus())
        }}
        padConnected={!!pad}
        padName={padName}
      />

      <main className="main">
        {view === 'home' && (
          <Home
            games={library.games}
            running={running}
            week={library.week}
            freeGames={freeGames}
            onSwitchTo={switchTo}
            onCloseGame={closeGame}
            selectedId={focusGame?.id ?? null}
            onSelect={setFocusId}
            onPlay={play}
            onFavorite={async (g) => setLibrary(await window.api.toggleFavorite(g.id))}
            onDetails={(g) => setDetailId(g.id)}
            onOpenLibrary={() => go('library')}
            onOpenSettings={() => go('settings')}
            onAddGame={() => window.api.addCustomGame().then(setLibrary)}
            loaded={loaded}
            refreshing={refreshing}
            accountsMissing={accountsMissing}
          />
        )}
        {view === 'library' && (
          <Library
            games={library.games}
            filter={filter}
            onFilter={setFilter}
            onOpen={setDetailId}
            onFocusGame={setFocusId}
            running={running}
            onAdd={() => window.api.addCustomGame().then(setLibrary)}
            onRefresh={refresh}
            refreshing={refreshing}
            loaded={loaded}
            warnings={library.warnings}
            onOpenSettings={() => go('settings')}
            searchRef={searchRef}
          />
        )}
        {view === 'settings' && (
          <div className="page-wrap">
            <SettingsPage
              notify={notify}
              onChanged={refresh}
              onDs4DefaultChanged={async () => setLibrary(await window.api.getLibrary())}
              lastSync={library.lastSync}
              refreshing={refreshing}
            />
          </div>
        )}
        {view === 'controller' && (
          <div className="page-wrap">
            <ControllerView pads={pads} />
          </div>
        )}
      </main>

      {pad && (
        <div className="pad-legend" aria-hidden="true">
          <span>
            <b>✕</b> Select
          </span>
          <span>
            <b>○</b> Back
          </span>
          <span>
            <b>L1 / R1</b> Switch tab
          </span>
        </div>
      )}

      {detail && (
        <GameDetail
          game={detail}
          running={isRunning(detail)}
          onSwitchTo={() => switchTo(detail)}
          onCloseGame={() => closeGame(detail)}
          onClose={() => setDetailId(null)}
          onPlay={() => play(detail)}
          onFavorite={async () => setLibrary(await window.api.toggleFavorite(detail.id))}
          onOpenFolder={async () => {
            const r = await window.api.openFolder(detail.id)
            if (!r.ok) notify(r.message ?? 'Could not open folder', 'error')
          }}
          onRemove={async () => {
            setDetailId(null)
            setLibrary(await window.api.removeCustomGame(detail.id))
          }}
          onToggleDs4={async () => setLibrary(await window.api.setGameDs4(detail.id, !detail.ds4Windows))}
          onRemoveSteamShortcut={() => removeSteamShortcut(detail)}
          onShowControllers={() => {
            setDetailId(null)
            go('controller')
          }}
        />
      )}

      {confirm && <ConfirmDialog confirm={confirm} onCancel={() => setConfirm(null)} />}

      {(launchStatus || toast) && (
        <div className="toast-stack">
          {launchStatus && (
            <div className="toast toast-busy" role="status">
              <span className="spinner" aria-hidden="true" />
              {launchStatus.text}
            </div>
          )}
          {toast && toast.text !== launchStatus?.text && <div className={`toast toast-${toast.kind}`}>{toast.text}</div>}
        </div>
      )}
    </div>
  )
}
