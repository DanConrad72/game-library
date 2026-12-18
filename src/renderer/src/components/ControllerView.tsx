import { useEffect, useRef, useState } from 'react'
import type { ConnectedController, SettingsView } from '../../../shared/types'
import { TEST_EXIT_HOLD_MS, controllerTestOn, onControllerTest, padKind, setControllerTest } from '../gamepad'
import GyroTest from './GyroTest'
import LightPicker, { LIGHT_LEVELS } from './LightPicker'
import PanelIcon from './PanelIcon'
import PhonePads from './PhonePads'

const PS_NAMES = ['✕', '◯', '□', '△', 'L1', 'R1', 'L2', 'R2', 'Share', 'Options', 'L3', 'R3', '↑', '↓', '←', '→', 'PS', 'Pad']
const XB_NAMES = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'LS', 'RS', '↑', '↓', '←', '→', 'Xbox']

type TestMode = 'none' | 'buttons' | 'motion'

// Last known list, so coming back to the page shows your controller at once.
let lastControllers: ConnectedController[] | null = null
let lastSettings: SettingsView | null = null

/** "Player 1 · Bluetooth · Battery 85%" */
function describe(c: ConnectedController): string {
  const parts = [`Player ${c.player ?? c.slot}`, c.connection === 'bluetooth' ? 'Bluetooth' : 'USB cable']
  if (c.battery >= 0) parts.push(`Battery ${c.battery}%${c.charging ? ' (charging)' : ''}`)
  else if (c.charging) parts.push('Charging')
  return parts.join(' · ')
}

/** A front view of a PS4 controller with its light bar lit in `color`. */
function PadArt({ color, level, off, missing }: { color: string; level: number; off: boolean; missing: boolean }): JSX.Element {
  return (
    <div
      className={`pad-art ${off ? 'is-off' : ''} ${missing ? 'is-missing' : ''}`}
      style={{ '--light': color, '--level': level } as React.CSSProperties}
      aria-hidden="true"
    >
      <span className="pad-art-light" />
      <svg viewBox="20 110 216 120">
        <path
          fill="#e8ebff"
          d="M80 126 H176 C202 126 216 144 221 170 L226 196 C229 214 217 224 203 219 C193 215 186 206 179 198 H77 C70 206 63 215 53 219 C39 224 27 214 30 196 L35 170 C40 144 54 126 80 126 Z"
        />
        <rect x="104" y="132" width="48" height="26" rx="5" fill="#d3d8f0" />
        <rect x="64" y="157" width="38" height="13" rx="4" fill="#6d74ff" />
        <rect x="76.5" y="144.5" width="13" height="38" rx="4" fill="#6d74ff" />
        <circle cx="172" cy="152" r="9" fill="#8e5cff" />
        <circle cx="191" cy="171" r="9" fill="#6d8bff" />
        <circle cx="153" cy="171" r="9" fill="#6d8bff" />
        <circle cx="172" cy="190" r="9" fill="#8e5cff" />
        <circle cx="103" cy="196" r="11" fill="#c4c9e2" />
        <circle cx="153" cy="196" r="11" fill="#c4c9e2" />
      </svg>
    </div>
  )
}

/** Live buttons, sticks and triggers (redrawn every frame while it's open). */
function ButtonTest({ pads }: { pads: Gamepad[] }): JSX.Element {
  const [, setTick] = useState(0)
  const circleSince = useRef(0)
  useEffect(() => {
    let raf = 0
    const loop = (): void => {
      setTick((t) => t + 1)
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [])

  const live = (navigator.getGamepads?.() ?? []).filter((p): p is Gamepad => !!p && p.connected)
  const all = live.length ? live : pads
  // Your PS4 controller as Windows sees it. (The Xbox controller Game Library makes from it for Epic games is left out.)
  const shown = all.some((p) => padKind(p.id) === 'playstation') ? all.filter((p) => padKind(p.id) === 'playstation') : all
  const circleDown = live.some((p) => p.buttons[1]?.pressed)
  if (!circleDown) circleSince.current = 0
  else if (!circleSince.current) circleSince.current = performance.now()
  const held = circleDown && performance.now() - circleSince.current > 300 && performance.now() - circleSince.current < TEST_EXIT_HOLD_MS

  return (
    <>
      <p className={`help test-banner ${held ? 'test-exiting' : ''}`}>
        {held
          ? 'Keep holding ◯ to stop testing…'
          : 'Press anything: it lights up below and does nothing else. To stop, hold ◯ for 2 seconds, press Esc, or click Done.'}
      </p>
      {shown.length === 0 && <p className="help">Press any button on your controller to show it here.</p>}
      {shown.map((p) => {
        const names = padKind(p.id) === 'playstation' ? PS_NAMES : XB_NAMES
        return (
          <div key={p.index} className="pad-test">
            <div className="pad-buttons">
              {p.buttons.slice(0, names.length).map((b, i) => (
                <span key={i} className={`pad-btn ${b.pressed ? 'down' : ''}`}>
                  {names[i] ?? i}
                </span>
              ))}
            </div>
            <div className="pad-sticks">
              {[0, 2].map((ax) => (
                <div key={ax} className="stick" aria-label={ax === 0 ? 'Left stick' : 'Right stick'}>
                  <span
                    className="stick-dot"
                    style={{ transform: `translate(${(p.axes[ax] ?? 0) * 30}px, ${(p.axes[ax + 1] ?? 0) * 30}px)` }}
                  />
                </div>
              ))}
              <div className="pad-triggers">
                {[6, 7].map((i) => (
                  <div key={i} className="pad-trigger">
                    <span>{names[i]}</span>
                    <div className="pad-trigger-bar">
                      <div style={{ width: `${Math.round((p.buttons[i]?.value ?? 0) * 100)}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )
      })}
    </>
  )
}

/** Your controller (status + light), a test, phones as controllers, and help. */
export default function ControllerView({ pads }: { pads: Gamepad[] }): JSX.Element {
  const [controllers, setControllers] = useState<ConnectedController[] | null>(lastControllers)
  const [settings, setSettingsState] = useState<SettingsView | null>(lastSettings)
  const [slot, setSlot] = useState(1)
  const [mode, setMode] = useState<TestMode>(controllerTestOn() ? 'buttons' : 'none')
  const [engineNote, setEngineNote] = useState<string | null>(null)

  const setSettings = (s: SettingsView): void => {
    lastSettings = s
    setSettingsState(s)
  }

  useEffect(() => {
    window.api.getSettings().then(setSettings)
    const look = (): void =>
      void window.api.listControllers().then((list) => {
        lastControllers = list
        setControllers(list)
      })
    look()
    const id = setInterval(look, 3000)
    return () => clearInterval(id)
  }, [])

  // The button test turns on controller support (and stops Game Library listening to the controller);
  // it can also end by holding ◯ or pressing Esc. Leaving the page ends it.
  useEffect(() => {
    const off = onControllerTest((on) => {
      setMode((m) => (on ? 'buttons' : m === 'buttons' ? 'none' : m))
      setEngineNote(null)
      void window.api.controllerTest(on).then((r) => !r.ok && setEngineNote(r.message ?? null))
    })
    return () => {
      off()
      setControllerTest(false)
    }
  }, [])

  const choose = (next: TestMode): void => {
    if (next === 'buttons') setControllerTest(true)
    else {
      if (controllerTestOn()) setControllerTest(false)
      setMode(next)
    }
  }

  const open = (url: string) => (e: React.MouseEvent) => {
    e.preventDefault()
    window.api.openExternal(url)
  }

  const list = controllers ?? []
  const main = list[0]
  const level = LIGHT_LEVELS.find(([id]) => id === settings?.lightBrightness)?.[2] ?? 0.7
  const mainColor = settings?.lightColors[(main?.slot ?? 1) - 1] ?? '#0000ff'

  return (
    <div className="page page-wide">
      <h1>Controllers</h1>

      <div className="page-cols ctl-cols">
        {/* Your controller: is it connected, and its light */}
        <section className="panel ctl-hero" data-nav-col>
          <div className="ctl-hero-top">
            <PadArt color={mainColor} level={level} off={settings?.lightBrightness === 'off'} missing={!main} />
            <div className="ctl-hero-text">
              {controllers === null ? (
                <h2>Looking for your controller…</h2>
              ) : main ? (
                <>
                  <h2>
                    <span className="ctl-live-dot" /> PS4 controller connected
                  </h2>
                  <p className={`ctl-meta ${main.battery >= 0 && main.battery <= 20 && !main.charging ? 'is-low' : ''}`}>
                    {describe(main)}
                  </p>
                  {list.slice(1).map((c) => (
                    <p key={c.slot} className="help ctl-more">
                      Another PS4 controller: {describe(c)}
                    </p>
                  ))}
                </>
              ) : (
                <>
                  <h2>No PS4 controller connected</h2>
                  <p className="help">
                    Press the PS button to turn it on, or plug it in with a USB cable. To pair a new one, open Windows Settings &gt;
                    Bluetooth.
                  </p>
                </>
              )}
            </div>
          </div>
          {settings && (
            <LightPicker settings={settings} onSettings={setSettings} slot={slot} onSlot={setSlot} connected={list.map((c) => c.slot)} />
          )}
        </section>

        {/* Test: buttons or motion, one at a time */}
        <section className="panel ctl-test" data-nav-col>
          <div className="panel-head">
            <h2>
              <PanelIcon name={mode === 'motion' ? 'motion' : 'pad'} />
              {mode === 'buttons' ? 'Testing buttons and sticks' : mode === 'motion' ? 'Testing the motion sensor' : 'Test your controller'}
            </h2>
            {mode !== 'none' && (
              <button className="btn btn-primary" onClick={() => choose('none')}>
                Done
              </button>
            )}
          </div>

          {mode === 'none' && (
            <>
              <div className="test-choices" data-nav-row>
                <button className="test-choice" data-nav-start onClick={() => choose('buttons')}>
                  <PanelIcon name="pad" />
                  <strong>Buttons and sticks</strong>
                  <span>Check every button, stick and trigger</span>
                </button>
                <button className="test-choice" onClick={() => choose('motion')}>
                  <PanelIcon name="motion" />
                  <strong>Motion sensor</strong>
                  <span>Check tilt and gyro aiming</span>
                </button>
              </div>
              <p className="help">While you test, your controller doesn't move around Game Library.</p>
            </>
          )}
          {mode === 'buttons' && (
            <>
              {engineNote && <p className="help phone-warn">{engineNote}</p>}
              <ButtonTest pads={pads} />
            </>
          )}
          {mode === 'motion' && <GyroTest bare />}
        </section>
      </div>

      <PhonePads />

      <details className="panel ctl-help">
        <summary data-nav>
          <PanelIcon name="help" />
          <strong>How it works and troubleshooting</strong>
        </summary>
        <div className="ctl-help-body">
          <div>
            <h3>Which games</h3>
            <ul className="fix-steps">
              <li>
                <strong>Epic games:</strong> press Play here. Your PS4 controller works as an Xbox controller (with rumble and your light
                colour) until you quit the game.
              </li>
              <li>
                <strong>Steam games:</strong> Steam handles your controller itself (Steam &gt; Settings &gt; Controller).
              </li>
              <li>
                <strong>Players:</strong> your PS4 controller is Player 1; phones come after it.
              </li>
            </ul>
          </div>
          <div>
            <h3>If something's off in an Epic game</h3>
            <ul className="fix-steps">
              <li>
                <strong>Every button counts twice:</strong> the game sees your PS4 controller and the Xbox one. Turn off the game's own
                PlayStation controller option if it has one.
              </li>
              <li>
                <strong>The stick moves the mouse pointer:</strong> that's Steam. In Steam, open Settings &gt; Controller and set the
                Desktop Layout to "Disabled", or close Steam while you play.
              </li>
              <li>
                <strong>No controller support at all:</strong> map buttons to keys with{' '}
                <a href="#" onClick={open('https://github.com/AntiMicroX/antimicrox')}>
                  AntiMicroX
                </a>
                .
              </li>
            </ul>
          </div>
        </div>
      </details>
    </div>
  )
}
