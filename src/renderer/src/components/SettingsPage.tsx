import { useEffect, useState } from 'react'
import type { ControllerEngine, SettingsView, SteamAccount, ToggleSetting } from '../../../shared/types'
import type { Toast } from '../App'
import PanelIcon from './PanelIcon'

interface Props {
  notify: (text: string, kind?: Toast['kind']) => void
  onChanged: () => void
  onDs4DefaultChanged: () => void
  lastSync: number | null
  refreshing: boolean
}

// The last values shown, so reopening Settings draws at once (fresh values replace them a moment later).
let lastSettings: SettingsView | null = null
let lastAccounts: SteamAccount[] = []

/** One setting: its name and explanation on the left, its control on the right (or underneath with `stack`). */
function Row({
  title,
  help,
  stack,
  box,
  children
}: {
  title: React.ReactNode
  help?: React.ReactNode
  stack?: boolean
  box?: boolean
  children?: React.ReactNode
}): JSX.Element {
  return (
    // data-nav-box: with a single control, the whole row is what the controller moves between.
    <div className={`setting-row ${stack ? 'stack' : ''}`} data-nav-box={box ? '' : undefined}>
      <div className="setting-text">
        <strong>{title}</strong>
        {help && <p className="help">{help}</p>}
      </div>
      {children && <div className="setting-control">{children}</div>}
    </div>
  )
}

export default function SettingsPage({ notify, onChanged, onDs4DefaultChanged, lastSync, refreshing }: Props): JSX.Element {
  const [settings, setSettingsState] = useState<SettingsView | null>(lastSettings)
  const [accounts, setAccountsState] = useState<SteamAccount[]>(lastAccounts)
  const [key, setKey] = useState('')
  const [signingIn, setSigningIn] = useState(false)

  const setSettings = (s: SettingsView): void => {
    lastSettings = s
    setSettingsState(s)
  }

  useEffect(() => {
    window.api.getSettings().then(setSettings)
    window.api.getSteamAccounts().then((a) => {
      lastAccounts = a
      setAccountsState(a)
    })
  }, [])

  if (!settings) return <div className="page page-wide" />

  const open = (url: string) => (e: React.MouseEvent) => {
    e.preventDefault()
    window.api.openExternal(url)
  }

  const builtIn = settings.controllerEngine !== 'ds4windows'

  const toggleRow = (key: ToggleSetting, title: string, help: string): JSX.Element => (
    <Row key={key} title={title} help={help} box>
      <button
        className={`switch ${settings[key] ? 'on' : ''}`}
        aria-pressed={settings[key]}
        aria-label={title}
        onClick={async () => setSettings(await window.api.setToggleSetting(key, !settings[key]))}
      >
        <span className="switch-knob" />
      </button>
    </Row>
  )

  return (
    <div className="page page-wide">
      <h1>Settings</h1>

      <div className="page-cols">
        {/* Where your games come from */}
        <div className="page-col" data-nav-col>
          <section className="panel">
            <div className="panel-head">
              <h2>
                <PanelIcon name="store" tint="var(--steam)" /> Steam
              </h2>
              <span className={`pill ${settings.steamFound ? 'pill-ok' : 'pill-off'}`}>
                {settings.steamFound ? 'Installed' : 'Not found'}
              </span>
            </div>

            <Row title="Steam account" box>
              <select
                className="select"
                aria-label="Steam account"
                value={settings.steamAccountId64 ?? ''}
                onChange={async (e) => {
                  setSettings(await window.api.setSteamAccount(e.target.value))
                  onChanged()
                }}
              >
                {accounts.length === 0 && <option value="">No accounts found. Sign in to Steam once.</option>}
                {accounts.map((a) => (
                  <option key={a.steamId64} value={a.steamId64}>
                    {a.personaName}
                    {a.mostRecent ? ' (last signed in)' : ''}
                  </option>
                ))}
              </select>
            </Row>

            <Row
              stack
              title={<>Steam Web API key {settings.hasSteamApiKey && <span className="pill pill-ok">Saved</span>}</>}
              help={
                <>
                  Needed to list Steam games you own but haven't installed. Get a free key at{' '}
                  <a href="#" onClick={open('https://steamcommunity.com/dev/apikey')}>
                    steamcommunity.com/dev/apikey
                  </a>{' '}
                  while signed in to the account above (for "Domain Name" type <code>localhost</code>). The key is stored encrypted on this
                  PC and only sent to Steam.
                </>
              }
            >
              <input
                className="input"
                type="password"
                aria-label="Steam Web API key"
                placeholder={settings.hasSteamApiKey ? '•••••••••••••••• (saved)' : 'Paste your 32-character key'}
                value={key}
                onChange={(e) => setKey(e.target.value)}
              />
              <button
                className="btn btn-primary"
                disabled={!/^[0-9A-Fa-f]{32}$/.test(key.trim())}
                onClick={async () => {
                  setSettings(await window.api.setSteamApiKey(key))
                  setKey('')
                  notify('Steam key saved. Loading your games…')
                  onChanged()
                }}
              >
                Save
              </button>
              {settings.hasSteamApiKey && (
                <button
                  className="btn"
                  onClick={async () => {
                    setSettings(await window.api.setSteamApiKey(''))
                    notify('Steam key removed.')
                  }}
                >
                  Remove
                </button>
              )}
            </Row>
            <p className="help panel-foot">If no games appear, set "Game details" to Public in your Steam profile's privacy settings.</p>
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2>
                <PanelIcon name="store" /> Epic Games
              </h2>
              <span className={`pill ${settings.epicSignedIn ? 'pill-ok' : 'pill-off'}`}>
                {settings.epicSignedIn ? `Signed in as ${settings.epicDisplayName}` : 'Signed out'}
              </span>
            </div>
            <Row
              box
              title="Epic account"
              help="Signing in lists every Epic game you own, including ones you haven't installed. You sign in on Epic's own page. Game Library keeps only the login token, encrypted on this PC. (Not needed for your PS4 controller.)"
            >
              {settings.epicSignedIn ? (
                <button
                  className="btn"
                  onClick={async () => {
                    setSettings(await window.api.epicSignOut())
                    notify('Signed out of Epic Games.')
                  }}
                >
                  Sign out
                </button>
              ) : (
                <button
                  className="btn btn-primary"
                  disabled={signingIn}
                  onClick={async () => {
                    setSigningIn(true)
                    const r = await window.api.epicSignIn()
                    setSigningIn(false)
                    notify(r.message ?? '', r.ok ? 'ok' : 'error')
                    if (r.ok) {
                      setSettings(await window.api.getSettings())
                      onChanged()
                    }
                  }}
                >
                  {signingIn ? 'Waiting for sign-in…' : 'Sign in to Epic Games'}
                </button>
              )}
            </Row>
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2>
                <PanelIcon name="refresh" /> Library
              </h2>
            </div>
            <Row box title="Refresh your games" help={`Last refreshed: ${lastSync ? new Date(lastSync).toLocaleString() : 'never'}`}>
              <button className="btn" onClick={onChanged} disabled={refreshing}>
                {refreshing ? 'Refreshing…' : 'Refresh now'}
              </button>
            </Row>
          </section>
        </div>

        {/* How you play */}
        <div className="page-col" data-nav-col>
          <section className="panel">
            <div className="panel-head">
              <h2>
                <PanelIcon name="pad" /> PS4 controller in Epic games
              </h2>
              {builtIn ? (
                <span className={`pill ${settings.builtInAvailable ? 'pill-ok' : 'pill-off'}`}>
                  {settings.builtInAvailable ? 'Ready' : 'Helper missing'}
                </span>
              ) : (
                <span className={`pill ${settings.ds4Path ? 'pill-ok' : 'pill-off'}`}>
                  {settings.ds4Path ? 'DS4Windows found' : 'DS4Windows not found'}
                </span>
              )}
            </div>
            <p className="help panel-intro">
              Most Epic games only understand Xbox controllers. When you play one, Game Library turns your PS4 controller into an Xbox
              controller and turns that off again when the game ends. Steam games are left alone: Steam handles controllers itself.
            </p>

            <Row
              box
              title="Turn on for Epic games"
              help="Applies to every Epic game. You can switch it off for one game from that game's page."
            >
              <button
                className={`switch ${settings.ds4ForEpic ? 'on' : ''}`}
                aria-pressed={settings.ds4ForEpic}
                aria-label="Turn on PS4 controller support for Epic games"
                onClick={async () => {
                  setSettings(await window.api.setDs4ForEpic(!settings.ds4ForEpic))
                  onDs4DefaultChanged()
                }}
              >
                <span className="switch-knob" />
              </button>
            </Row>

            <Row
              box
              title="Handled by"
              help={
                builtIn
                  ? 'Built in: nothing else to install or open. It starts in under a second, passes rumble to your controller and lights it up in your player colour. Needs the ViGEmBus driver (DS4Windows installed it for you).'
                  : 'DS4Windows opens in the background while you play and closes afterwards. If it was already open, it is left open.'
              }
            >
              <div className="chips" data-nav-row>
                {(
                  [
                    ['builtin', 'Game Library'],
                    ['ds4windows', 'DS4Windows']
                  ] as [ControllerEngine, string][]
                ).map(([id, label]) => (
                  <button
                    key={id}
                    className={`chip ${settings.controllerEngine === id ? 'active' : ''}`}
                    aria-pressed={settings.controllerEngine === id}
                    data-nav-current={settings.controllerEngine === id ? '' : undefined}
                    onClick={async () => setSettings(await window.api.setControllerEngine(id))}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </Row>

            {!builtIn && (
              <Row
                stack
                title="DS4Windows location"
                help={
                  <>
                    {!settings.ds4Path && (
                      <>
                        Download it from{' '}
                        <a href="#" onClick={open('https://github.com/schmaldeo/DS4Windows/releases')}>
                          github.com/schmaldeo/DS4Windows
                        </a>
                        , unzip it, open it once to install its driver, then click Browse and pick DS4Windows.exe.{' '}
                      </>
                    )}
                    In DS4Windows, keep "Run at Windows startup" off. Otherwise it would also be running during your Steam games.
                  </>
                }
              >
                <input
                  className="input"
                  readOnly
                  value={settings.ds4Path ?? ''}
                  placeholder="DS4Windows.exe not found"
                  title={settings.ds4Path ?? ''}
                />
                <button className="btn" onClick={async () => setSettings(await window.api.browseDs4Path())}>
                  Browse…
                </button>
              </Row>
            )}
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2>
                <PanelIcon name="play" /> When you play
              </h2>
            </div>
            <p className="help panel-intro">
              Keeps the game in front of everything, then brings you back here when you're done — like a console.
            </p>
            {toggleRow(
              'minimizeOnPlay',
              'Put the game in front and minimize Game Library',
              "As soon as the game's window opens. Press Ctrl+Shift+G any time to come back here."
            )}
            {toggleRow('returnOnExit', 'Come back when the game closes', 'Game Library returns to the home screen after you quit.')}
            {toggleRow(
              'minimizeStoreLaunchers',
              'Also minimize the Steam and Epic Games launchers',
              'Stops their windows from popping up over the game.'
            )}
            {toggleRow(
              'warmEpic',
              'Have Epic Games ready in the background',
              'Opens the Epic Games launcher quietly when Game Library starts, so Epic games start right away instead of waiting for it to open and update.'
            )}
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2>
                <PanelIcon name="screen" /> Screen
              </h2>
            </div>
            {toggleRow(
              'fullscreenOnOpen',
              'Open in full screen',
              'Game Library fills the whole screen when it opens. Press Esc to make it a window, F11 to switch back and forth.'
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
