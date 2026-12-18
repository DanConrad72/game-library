import { useRef, useState } from 'react'
import type { LightBrightness, LightChange, SettingsView } from '../../../shared/types'

export const LIGHT_PRESETS: [string, string][] = [
  ['Blue', '#0000ff'],
  ['Sky blue', '#0080ff'],
  ['Cyan', '#00ffff'],
  ['Mint', '#00ff80'],
  ['Green', '#00ff00'],
  ['Lime', '#80ff00'],
  ['Yellow', '#ffff00'],
  ['Orange', '#ff6000'],
  ['Red', '#ff0000'],
  ['Pink', '#ff0080'],
  ['Magenta', '#ff00ff'],
  ['Purple', '#8000ff'],
  ['White', '#ffffff']
]

/** Brightness levels, and how strongly the on-screen preview glows for each. */
export const LIGHT_LEVELS: [LightBrightness, string, number][] = [
  ['off', 'Off', 0],
  ['low', 'Low', 0.35],
  ['medium', 'Medium', 0.7],
  ['high', 'High', 1]
]

interface Props {
  settings: SettingsView
  onSettings: (s: SettingsView) => void
  /** The controller being edited (1-4) */
  slot: number
  onSlot: (slot: number) => void
  /** Controller numbers connected right now */
  connected: number[]
}

/** Light bar colour and brightness. Edits your controller; other numbers are one button away. */
export default function LightPicker({ settings, onSettings, slot, onSlot, connected }: Props): JSX.Element {
  const [others, setOthers] = useState(slot !== (connected[0] ?? 1))
  const customTimer = useRef<ReturnType<typeof setTimeout>>()
  const color = settings.lightColors[slot - 1]
  const save = async (change: LightChange): Promise<void> => onSettings(await window.api.setLights(change))

  // The colour dialog reports every step while you drag: show them at once, save the last one.
  const pickCustom = (value: string): void => {
    onSettings({ ...settings, lightColors: settings.lightColors.map((c, i) => (i === slot - 1 ? value : c)) })
    clearTimeout(customTimer.current)
    customTimer.current = setTimeout(() => void save({ slot, color: value }), 200)
  }

  return (
    <div className="light-picker">
      <div className="setting-row stack" data-nav-box>
        <div className="setting-text">
          <strong>{others ? `Light colour for controller ${slot}` : 'Light colour'}</strong>
        </div>
        <div className="setting-control">
          <div className="swatches" data-nav-row>
            {LIGHT_PRESETS.map(([name, hex]) => (
              <button
                key={hex}
                className={`swatch ${color === hex ? 'active' : ''}`}
                style={{ background: hex }}
                aria-label={name}
                aria-pressed={color === hex}
                data-nav-current={color === hex ? '' : undefined}
                title={name}
                onClick={() => void save({ slot, color: hex })}
              />
            ))}
            <label className={`swatch swatch-custom ${LIGHT_PRESETS.some(([, hex]) => hex === color) ? '' : 'active'}`} title="Any colour">
              <input type="color" aria-label="Any colour" value={color} onChange={(e) => pickCustom(e.target.value)} />
            </label>
          </div>
        </div>
      </div>

      <div className="setting-row" data-nav-box>
        <div className="setting-text">
          <strong>Brightness</strong>
        </div>
        <div className="setting-control">
          <div className="chips" data-nav-row>
            {LIGHT_LEVELS.map(([id, label]) => (
              <button
                key={id}
                className={`chip ${settings.lightBrightness === id ? 'active' : ''}`}
                aria-pressed={settings.lightBrightness === id}
                data-nav-current={settings.lightBrightness === id ? '' : undefined}
                onClick={() => void save({ brightness: id })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {others ? (
        <div className="setting-row" data-nav-box>
          <div className="setting-text">
            <strong>Controller</strong>
            <p className="help">Each controller number has its own colour, so players can tell them apart.</p>
          </div>
          <div className="setting-control">
            <div className="chips" data-nav-row>
              {settings.lightColors.map((c, i) => (
                <button
                  key={i}
                  className={`chip ${slot === i + 1 ? 'active' : ''}`}
                  aria-pressed={slot === i + 1}
                  data-nav-current={slot === i + 1 ? '' : undefined}
                  onClick={() => onSlot(i + 1)}
                >
                  <span className="light-dot" style={{ background: c }} />
                  {i + 1}
                  {connected.includes(i + 1) && <span className="chip-count">connected</span>}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <button className="link light-others" onClick={() => setOthers(true)}>
          Colours for other controllers
        </button>
      )}
    </div>
  )
}
