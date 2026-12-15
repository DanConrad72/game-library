import { useEffect, useState } from 'react'
import { padKind } from '../gamepad'
import GyroTest from './GyroTest'
import PhonePads from './PhonePads'

const PS_NAMES = ['✕', '◯', '□', '△', 'L1', 'R1', 'L2', 'R2', 'Share', 'Options', 'L3', 'R3', '↑', '↓', '←', '→', 'PS', 'Pad']
const XB_NAMES = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'LS', 'RS', '↑', '↓', '←', '→', 'Xbox']

/** Live view of every connected controller, so you can see what Windows detects. */
export default function ControllerView({ pads }: { pads: Gamepad[] }): JSX.Element {
  const [, setTick] = useState(0)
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
  const list = live.length ? live : pads
  const open = (url: string) => (e: React.MouseEvent) => {
    e.preventDefault()
    window.api.openExternal(url)
  }

  return (
    <div className="page">
      <h1>Controllers</h1>

      <PhonePads />

      <section className="panel">
        <div className="panel-head">
          <h2>Connected now</h2>
        </div>
        {list.length === 0 && (
          <p className="help">
            Press any button on your controller to show it here. (Windows only reports a controller after a button press.) If nothing appears,
            plug it in or pair it over Bluetooth.
          </p>
        )}
        {list.map((p) => {
          const kind = padKind(p.id)
          const names = kind === 'playstation' ? PS_NAMES : XB_NAMES
          return (
            <div key={p.index} className="pad">
              <div className="pad-title">
                <strong>{kind === 'playstation' ? 'PlayStation controller' : kind === 'xbox' ? 'Xbox controller' : 'Controller'}</strong>
                <span className="help">{p.id}</span>
              </div>
              <div className="pad-buttons">
                {p.buttons.slice(0, names.length).map((b, i) => (
                  <span key={i} className={`pad-btn ${b.pressed ? 'down' : ''}`}>
                    {names[i] ?? i}
                  </span>
                ))}
              </div>
              <div className="pad-sticks">
                {[0, 2].map((ax) => (
                  <div key={ax} className="stick">
                    <span
                      className="stick-dot"
                      style={{ transform: `translate(${(p.axes[ax] ?? 0) * 22}px, ${(p.axes[ax + 1] ?? 0) * 22}px)` }}
                    />
                  </div>
                ))}
              </div>
              {kind === 'playstation' && (
                <p className="help">
                  Most PC games only understand Xbox controllers, which is why this PS4 controller can be ignored in Epic games. Use the
                  controller fix below.
                </p>
              )}
            </div>
          )
        })}
      </section>

      <GyroTest />

      <section className="panel">
        <div className="panel-head">
          <h2>How your controller works here</h2>
        </div>
        <ol className="fix-steps">
          <li>
            <strong>Epic games:</strong> press Play in Game Library. DS4Windows opens in the background, turns your PS4 controller into an
            Xbox controller, and closes when you quit the game. (Set it up under Settings &gt; DS4Windows.)
          </li>
          <li>
            <strong>Steam games:</strong> DS4Windows is not started. Steam handles the controller itself (Steam &gt; Settings &gt;
            Controller &gt; PlayStation controller support).
          </li>
        </ol>
        <p className="help">If something's off during an Epic game:</p>
        <ul className="fix-steps">
          <li>
            <strong>Every button counts twice:</strong> the game sees both your PS4 controller and the Xbox one. In DS4Windows, open
            Settings and turn on "Hide DS4 Controller" (it uses a small add-on called HidHide).
          </li>
          <li>
            <strong>The stick moves the mouse pointer:</strong> that's Steam's desktop controls. In Steam, open Settings &gt; Controller and
            set the Desktop Layout to "Disabled", or close Steam while you play.
          </li>
          <li>
            <strong>The game has no controller support at all:</strong> DS4Windows can't help with that alone. Use{' '}
            <a href="#" onClick={open('https://github.com/AntiMicroX/antimicrox')}>
              AntiMicroX
            </a>{' '}
            to map buttons to keyboard keys.
          </li>
        </ul>
      </section>
    </div>
  )
}
