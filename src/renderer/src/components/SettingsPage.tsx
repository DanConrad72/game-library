import { useEffect, useState } from 'react'
import type { SettingsView, SteamAccount, ToggleSetting } from '../../../shared/types'
import type { Toast } from '../App'

interface Props {
  notify: (text: string, kind?: Toast['kind']) => void
  onChanged: () => void
  onDs4DefaultChanged: () => void
  lastSync: number | null
  refreshing: boolean
}

export default function SettingsPage({ notify, onChanged, onDs4DefaultChanged, lastSync, refreshing }: Props): JSX.Element {
  const [settings, setSettings] = useState<SettingsView | null>(null)
  const [accounts, setAccounts] = useState<SteamAccount[]>([])
  const [key, setKey] = useState('')
  const [signingIn, setSigningIn] = useState(false)

  useEffect(() => {
    window.api.getSettings().then(setSettings)
    window.api.getSteamAccounts().then(setAccounts)
  }, [])

  if (!settings) return <div className="page" />

  const open = (url: string) => (e: React.MouseEvent) => {
    e.preventDefault()
    window.api.openExternal(url)
  }

  const toggleRow = (key: ToggleSetting, title: string, help: string): JSX.Element => (
    <div className="toggle-row" data-nav-box key={key}>
      <div>
        <strong>{title}</strong>
        <p className="help">{help}</p>
      </div>
      <button
        className={`switch ${settings[key] ? 'on' : ''}`}
        aria-pressed={settings[key]}
        aria-label={title}
        onClick={async () => setSettings(await window.api.setToggleSetting(key, !settings[key]))}
      >
        <span className="switch-knob" />
      </button>
    </div>
  )

  return (
    <div className="page">
      <h1>Settings</h1>

      <section className="panel">
        <div className="panel-head">
          <h2>
            <span className="dot dot-steam" /> Steam
          </h2>
          <span className={`pill ${settings.steamFound ? 'pill-ok' : 'pill-off'}`}>{settings.steamFound ? 'Installed' : 'Not found'}</span>
        </div>

        <label className="field">
          <span>Steam account</span>
          <select
            className="select"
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
        </label>

        <div className="field">
          <span>
            Steam Web API key {settings.hasSteamApiKey && <span className="pill pill-ok">Saved</span>}
          </span>
          <p className="help">
            Needed to list Steam games you own but haven't installed. Get a free key at{' '}
            <a href="#" onClick={open('https://steamcommunity.com/dev/apikey')}>
              steamcommunity.com/dev/apikey
            </a>{' '}
            while signed in to the account above (for "Domain Name" type <code>localhost</code>). The key is stored encrypted on this PC
            and only sent to Steam.
          </p>
          <div className="row">
            <input
              className="input"
              type="password"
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
          </div>
          <p className="help">If no games appear, set "Game details" to Public in your Steam profile's privacy settings.</p>
        </div>
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>
            <span className="dot dot-epic" /> Epic Games
          </h2>
          <span className={`pill ${settings.epicSignedIn ? 'pill-ok' : 'pill-off'}`}>
            {settings.epicSignedIn ? `Signed in as ${settings.epicDisplayName}` : 'Signed out'}
          </span>
        </div>
        <p className="help">
          Signing in lists every Epic game you own, including ones you haven't installed. You sign in on Epic's own page. Game Library
          keeps only the login token, encrypted on this PC. (Not needed for DS4Windows.)
        </p>
        <div className="row">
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
        </div>
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>🎮 DS4Windows</h2>
          <span className={`pill ${settings.ds4Path ? 'pill-ok' : 'pill-off'}`}>{settings.ds4Path ? 'Found' : 'Not found'}</span>
        </div>
        <p className="help">
          DS4Windows makes your PS4 controller work as an Xbox controller. Game Library opens it when you play an Epic game and closes it
          when the game ends, so it never runs during Steam games. If DS4Windows is already open when you start a game, it's left open.
        </p>

        <div className="toggle-row" data-nav-box>
          <div>
            <strong>Start DS4Windows for Epic games</strong>
            <p className="help">Applies to every Epic game. You can switch it off for one game from that game's page.</p>
          </div>
          <button
            className={`switch ${settings.ds4ForEpic ? 'on' : ''}`}
            aria-pressed={settings.ds4ForEpic}
            aria-label="Start DS4Windows for Epic games"
            onClick={async () => {
              setSettings(await window.api.setDs4ForEpic(!settings.ds4ForEpic))
              onDs4DefaultChanged()
            }}
          >
            <span className="switch-knob" />
          </button>
        </div>

        <div className="field">
          <span>Location</span>
          <div className="row">
            <input className="input" readOnly value={settings.ds4Path ?? ''} placeholder="DS4Windows.exe not found" title={settings.ds4Path ?? ''} />
            <button className="btn" onClick={async () => setSettings(await window.api.browseDs4Path())}>
              Browse…
            </button>
          </div>
          {!settings.ds4Path && (
            <p className="help">
              Download it from{' '}
              <a href="#" onClick={open('https://github.com/schmaldeo/DS4Windows/releases')}>
                github.com/schmaldeo/DS4Windows
              </a>
              , unzip it, open it once to install its driver, then click Browse and pick DS4Windows.exe.
            </p>
          )}
        </div>
        <p className="help">
          In DS4Windows, keep "Run at Windows startup" off. Otherwise it would also be running during your Steam games.
        </p>
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>Screen</h2>
        </div>
        {toggleRow('fullscreenOnOpen', 'Open in full screen', 'Game Library fills the whole screen when it opens. Press Esc to make it a window, F11 to switch back and forth.')}
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>When you play</h2>
        </div>
        <p className="help">Keeps the game in front of everything, then brings you back here when you're done — like a console.</p>
        {toggleRow('minimizeOnPlay', 'Put the game in front and minimize Game Library', 'As soon as the game\'s window opens. Press Ctrl+Shift+G any time to come back here.')}
        {toggleRow('returnOnExit', 'Come back when the game closes', 'Game Library returns to the home screen after you quit.')}
        {toggleRow('minimizeStoreLaunchers', 'Also minimize the Steam and Epic Games launchers', 'Stops their windows from popping up over the game.')}
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>Library</h2>
        </div>
        <p className="help">Last refreshed: {lastSync ? new Date(lastSync).toLocaleString() : 'never'}</p>
        <div className="row">
          <button className="btn" onClick={onChanged} disabled={refreshing}>
            {refreshing ? 'Refreshing…' : 'Refresh now'}
          </button>
        </div>
      </section>
    </div>
  )
}
