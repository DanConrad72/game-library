import { useEffect, useState } from 'react'
import type { PhonePadType, PhonePadsView } from '../../../shared/types'

const PLAYER_COLORS = ['#3d7bff', '#ff4d5a', '#3ecf6e', '#ff6fc8']

const TYPES: { id: PhonePadType; label: string }[] = [
  { id: 'auto', label: 'Automatic' },
  { id: 'ds4', label: 'PS4 controller' },
  { id: 'x360', label: 'Xbox controller' }
]

/** One sentence on what phones are right now, and why. */
function typeExplanation(v: PhonePadsView): { text: string; warn: boolean } {
  if (v.padType === 'auto') {
    return v.ds4WindowsRunning
      ? {
          text: 'DS4Windows is running, so phones join as Xbox controllers — the same kind your PS4 controller becomes through DS4Windows. Everyone works in every game, numbered Player 1, 2, 3, 4.',
          warn: false
        }
      : {
          text: 'Phones join as PS4 controllers. When you start DS4Windows for your own PS4 controller, phones switch to Xbox controllers by themselves, so you can play together.',
          warn: false
        }
  }
  if (v.padType === 'ds4' && v.ds4WindowsRunning) {
    return {
      text: 'DS4Windows turns your PS4 controller into an Xbox controller, but phones are set to PS4 controllers — many games only listen to one kind, so co-op may not work. Choose Automatic.',
      warn: true
    }
  }
  return v.padType === 'x360'
    ? { text: 'Phones join as Xbox controllers, which every PC game supports.', warn: false }
    : { text: 'Phones join as PS4 controllers (Steam and games with PlayStation support show PS4 buttons).', warn: false }
}

function since(ms: number | null): string {
  if (!ms) return ''
  const min = Math.floor((Date.now() - ms) / 60_000)
  return min < 1 ? 'just now' : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`
}

/** Turn phones into PS4 controllers: one QR code / link per player. */
export default function PhonePads(): JSX.Element {
  const [view, setView] = useState<PhonePadsView | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState<number | null>(null)

  useEffect(() => {
    window.api.getPhonePads().then(setView)
    return window.api.onPhonePadsChanged(setView)
  }, [])

  if (!view) return <section className="panel phone-panel" />

  const toggle = async (): Promise<void> => {
    setBusy(true)
    try {
      setView(await window.api.setPhonePadsEnabled(!view.enabled))
    } finally {
      setBusy(false)
    }
  }

  const copy = async (slot: number, url: string): Promise<void> => {
    await navigator.clipboard.writeText(url)
    setCopied(slot)
    setTimeout(() => setCopied((c) => (c === slot ? null : c)), 1800)
  }

  const connectedCount = view.slots.filter((s) => s.connected).length
  const explain = typeExplanation(view)

  return (
    <section className="panel phone-panel">
      <div className="fix-head" data-nav-box>
        <div>
          <h2>Phone controllers</h2>
          <p className="help">
            Use a phone as a controller: scan a player's QR code with the phone's camera. The phone shows a PS4 layout, and games see a
            real controller. Up to 4 phones, one per player. The phone and this PC must be on the same Wi-Fi.
          </p>
        </div>
        <button
          className={`switch ${view.enabled ? 'on' : ''}`}
          onClick={toggle}
          disabled={busy}
          aria-pressed={view.enabled}
          aria-label="Phone controllers"
        >
          <span className="switch-knob" />
        </button>
      </div>

      {view.error && <div className="banner banner-error">{view.error}</div>}

      {view.enabled && !view.address && (
        <div className="banner banner-error">This PC isn't connected to a network. Connect to your Wi-Fi to use phone controllers.</div>
      )}

      {view.enabled && view.address && (
        <>
          {view.firewallAllowed === false && (
            <div className="banner">
              <div>
                <strong>Let phones through Windows Firewall.</strong> Your Wi-Fi is treated as a public network, so Windows blocks phones from
                connecting until you allow it (Windows will ask for permission once).
              </div>
              <button className="btn-pill" onClick={async () => setView(await window.api.allowPhoneFirewall())}>
                Allow phones
              </button>
            </div>
          )}
          <div className="phone-type">
            <span className="phone-type-label">Phones act as</span>
            <div className="chips phone-type-chips">
              {TYPES.map((t) => (
                <button
                  key={t.id}
                  className={`chip ${view.padType === t.id ? 'active' : ''}`}
                  onClick={async () => setView(await window.api.setPhonePadType(t.id))}
                >
                  {t.label}
                  {t.id === 'auto' && view.padType === 'auto' && <span className="chip-count">{view.kind === 'x360' ? 'Xbox now' : 'PS4 now'}</span>}
                </button>
              ))}
            </div>
            <p className={`help ${explain.warn ? 'phone-warn' : ''}`}>{explain.text}</p>
          </div>

          <div className="phone-slots">
            {view.slots.map((s) => (
              <div key={s.slot} className={`phone-slot ${s.connected ? 'live' : ''}`} style={{ '--player': PLAYER_COLORS[s.slot - 1] } as React.CSSProperties}>
                <div className="phone-slot-head">
                  <span className="player-dot" />
                  <strong>Player {s.slot}</strong>
                  <span className="phone-state">
                    {s.connected
                      ? `Connected · ${since(s.since)}${s.kind ? ` · ${s.kind === 'x360' ? 'Xbox' : 'PS4'}` : ''}${s.gamePlayer ? ` · Player ${s.gamePlayer} in games` : ''}`
                      : 'Waiting for a phone'}
                  </span>
                </div>
                <div className="phone-qr">{s.qr && <img src={s.qr} alt={`QR code for player ${s.slot}`} draggable={false} />}</div>
                <div className="phone-device">{s.connected ? s.device : 'Scan with the phone camera'}</div>
                <div className="phone-link" title={s.url}>
                  {s.url.replace(/^http:\/\//, '')}
                </div>
                <div className="phone-actions">
                  <button className="btn btn-small" onClick={() => copy(s.slot, s.url)}>
                    {copied === s.slot ? 'Copied ✓' : 'Copy link'}
                  </button>
                  {s.connected ? (
                    <button className="btn btn-small btn-danger" onClick={async () => setView(await window.api.disconnectPhone(s.slot))}>
                      Disconnect
                    </button>
                  ) : (
                    <button className="btn btn-small" onClick={async () => setView(await window.api.resetPhoneLink(s.slot))} title="Make a new private link (the old one stops working)">
                      New link
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
          <p className="help phone-note">
            {connectedCount ? `${connectedCount} phone${connectedCount === 1 ? '' : 's'} connected. ` : ''}
            Each link is private to one player. Send it to a friend's phone with "Copy link", or tap "New link" to stop an old one working.
            On the phone, tap "Full screen" for the best layout.
          </p>
        </>
      )}
    </section>
  )
}
