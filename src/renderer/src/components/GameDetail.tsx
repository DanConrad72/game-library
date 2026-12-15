import { useEffect, useRef, useState } from 'react'
import type { ControllerFixResult, Game } from '../../../shared/types'
import Cover from './Cover'
import { STORE_NAME, formatBytes, formatDate, formatPlaytime, heroArt } from '../art'

interface Props {
  game: Game
  running: boolean
  onSwitchTo: () => void
  onCloseGame: () => void
  onClose: () => void
  onPlay: () => void
  onFavorite: () => void
  onOpenFolder: () => void
  onRemove: () => void
  onToggleDs4: () => void
  onRemoveSteamShortcut: () => Promise<ControllerFixResult>
  onShowControllers: () => void
}

/** Wide banner art, trying each hero image (then the cover) until one loads. */
function Banner({ game }: { game: Game }): JSX.Element {
  const urls = [...heroArt(game), ...game.covers]
  const [i, setI] = useState(0)
  useEffect(() => setI(0), [game.id])
  return <div className="modal-banner">{urls[i] && <img src={urls[i]} alt="" draggable={false} onError={() => setI((n) => n + 1)} />}</div>
}

export default function GameDetail(p: Props): JSX.Element {
  const { game } = p
  const [busy, setBusy] = useState(false)
  const playRef = useRef<HTMLButtonElement>(null)

  // Focus Play on open; put focus back on the card that opened this page when it closes.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    playRef.current?.focus()
    return () => {
      if (opener?.isConnected) opener.focus()
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      // A confirm dialog on top handles Esc itself.
      if (e.key === 'Escape' && !document.querySelector('.confirm')) p.onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [game.id])

  const facts: [string, string | null][] = [
    ['Store', STORE_NAME[game.store]],
    ['Status', game.installed ? 'Installed' : 'Not installed'],
    ['Size', formatBytes(game.sizeBytes)],
    ['Playtime', formatPlaytime(game.playtimeMinutes)],
    ['Last played', formatDate(game.lastPlayed)],
    ['Folder', game.installPath ?? null]
  ]

  const removeShortcut = async (): Promise<void> => {
    setBusy(true)
    try {
      await p.onRemoveSteamShortcut()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && p.onClose()}>
      <div className="modal" data-nav-scope="modal" role="dialog" aria-label={game.title}>
        <Banner game={game} />
        <div className="modal-hero">
          <div className="modal-cover">
            <Cover covers={game.covers} title={game.title} eager />
          </div>
          <div className="modal-info">
            <h2>{game.title}</h2>
            <div className="actions">
              {p.running ? (
                <>
                  <button ref={playRef} className="btn-play" onClick={p.onSwitchTo}>
                    ⇥ Switch to game
                  </button>
                  <button className="btn btn-danger" onClick={p.onCloseGame}>
                    ✕ Close game
                  </button>
                </>
              ) : (
                <button ref={playRef} className="btn-play" onClick={p.onPlay}>
                  {game.installed ? '▶  Play' : '⬇  Install'}
                </button>
              )}
              <button className={`btn ${game.favorite ? 'btn-fav' : ''}`} onClick={p.onFavorite}>
                {game.favorite ? '★ Favorite' : '☆ Favorite'}
              </button>
              {game.installed && (
                <button className="btn" onClick={p.onOpenFolder}>
                  Open folder
                </button>
              )}
              {game.store === 'custom' && (
                <button className="btn btn-danger" onClick={p.onRemove}>
                  Remove
                </button>
              )}
            </div>
            <dl className="facts">
              {facts
                .filter(([, v]) => v)
                .map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd title={v ?? ''}>{v}</dd>
                  </div>
                ))}
            </dl>
          </div>
          <button className="modal-close" onClick={p.onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <section className="fix">
          <div className="fix-head" data-nav-box>
            <div>
              <h3>Controller</h3>
              {game.store === 'epic' && (
                <p>
                  <strong>Start DS4Windows with this game.</strong> When you press Play here, DS4Windows opens in the background so your PS4
                  controller works as an Xbox controller, and it closes again when you quit the game. Steam games are not affected.
                </p>
              )}
              {game.store === 'steam' && (
                <p>
                  Steam handles controllers for its own games, so DS4Windows is never started for this one. If your PS4 controller doesn't
                  work, open Steam &gt; Settings &gt; Controller and turn on PlayStation controller support.
                </p>
              )}
              {game.store === 'custom' && <p>Controller settings are only available for Epic and Steam games.</p>}
            </div>
            {game.store === 'epic' && (
              <button
                className={`switch ${game.ds4Windows ? 'on' : ''}`}
                onClick={p.onToggleDs4}
                aria-pressed={game.ds4Windows}
                aria-label="Start DS4Windows with this game"
              >
                <span className="switch-knob" />
              </button>
            )}
          </div>
          {game.store === 'epic' && game.ds4Windows && (
            <p className="fix-note">
              Only works when you start the game from Game Library. Starting it from the Epic launcher won't open DS4Windows. If every button
              press counts twice, turn on "Hide DS4 Controller" (HidHide) in DS4Windows.
            </p>
          )}
          {game.steamShortcut && (
            <div className="fix-legacy">
              <p className="fix-note">This game is still in Steam from the earlier Steam-based fix.</p>
              <button className="btn btn-small" disabled={busy} onClick={removeShortcut}>
                {busy ? 'Removing…' : 'Remove it from Steam'}
              </button>
            </div>
          )}
          <button className="link" onClick={p.onShowControllers}>
            Test my controller →
          </button>
        </section>
      </div>
    </div>
  )
}
