import { app, BrowserWindow, dialog, globalShortcut, ipcMain, session, shell } from 'electron'
import { randomUUID } from 'crypto'
import { spawn } from 'child_process'
import fs from 'fs'
import path from 'path'
import type { ActionResult, Game, SettingsView, ToggleSetting } from '../shared/types'
import { getLaunchTarget, runLaunchHelper, setControllerFix, steamRunUri } from './controllerFix'
import { findDs4Path, getDs4Games, isDs4Running, runDs4Watch, saveDs4Games, setDs4Path, startDs4, stopDs4 } from './ds4'
import { Ds4Sessions } from './ds4Session'
import { epicAccount, epicInstalled, epicSignIn, epicSignOut, epicUri } from './epic'
import { findGame, getLibrary, refreshLibrary } from './library'
import { getFreeGames } from './epicFree'
import { SessionTracker } from './sessions'
import { foreground } from './foreground'
import { PhonePads } from './phonePads'
import { getSteamAccounts, getSteamPath, resolveSteamAccount } from './steam'
import { getSecrets, getSettings, getUserState, saveSecrets, saveSettings, saveUserState, updateGameState } from './store'

let mainWindow: BrowserWindow | null = null

// ---------------- background helper modes ----------------
// "--ds4-watch epic:<app>,…"  closes DS4Windows after those games end (started if Game Library closes first)
// "--launch epic:<app>"       older Steam-shortcut controller fix (started by Steam)

// Development: "--user-data=<dir>" runs against a separate data folder, "--shot=<file.png>" saves a
// screenshot after a few seconds and quits, "--view=<home|library|…>" picks the opening page.
const argValue = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const userDataArg = argValue('user-data')
if (userDataArg) app.setPath('userData', userDataArg)
const shotFile = argValue('shot')

const launchTarget = getLaunchTarget(process.argv)
const ds4WatchIndex = process.argv.indexOf('--ds4-watch')
const ds4Target = ds4WatchIndex >= 0 ? process.argv[ds4WatchIndex + 1] : undefined

if (launchTarget || ds4Target) {
  app.whenReady().then(async () => {
    try {
      // The watcher runs unseen; if it fails, Game Library closes DS4Windows the next time it opens.
      if (ds4Target) await runDs4Watch(ds4Target).catch(() => undefined)
      else await runLaunchHelper(launchTarget!)
    } catch (e) {
      await dialog.showMessageBox({ type: 'error', title: 'Game Library', message: 'Could not start the game', detail: String((e as Error).message ?? e) })
    }
    app.quit()
  })
  app.on('window-all-closed', () => {
    /* keep running until the game exits */
  })
} else {
  startUi()
}

// ---------------- normal UI mode ----------------

function startUi(): void {
  if (!app.requestSingleInstanceLock()) {
    app.quit()
    return
  }
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  app.whenReady().then(() => {
    allowSonyControllerHid()
    registerIpc()
    createWindow()
    tracker.start()
    // Once the tracker has had a look at what's running: close DS4Windows if an earlier run left it on.
    setTimeout(() => void ds4Sessions.resume(getDs4Games()).catch(() => undefined), 10_000)
    // Ctrl+Shift+G brings Game Library back from inside a game.
    globalShortcut.register('Control+Shift+G', bringToFront)
    foreground.warmUp()
    phonePads.init()
    setInterval(() => phonePads.watchdog(), 1000)
  })
  app.on('window-all-closed', () => app.quit())
  app.on('will-quit', () => {
    handOffDs4()
    globalShortcut.unregisterAll()
    tracker.stop()
    foreground.stop()
    phonePads.shutdown()
  })
}

function bringToFront(): void {
  const win = mainWindow
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  // Windows blocks background apps from taking focus; the helper does the user-requested switch.
  void foreground.window(win.getNativeWindowHandle()).then(() => win.focus())
}

/** Phones on the same Wi-Fi acting as PS4 controllers. */
const phonePads = new PhonePads(() => {
  if (!mainWindow) return
  void phonePads.view().then((v) => mainWindow?.webContents.send('phone:changed', v))
})

/** Watches for running games and records play sessions. */
const tracker = new SessionTracker(
  () => getLibrary().games,
  (running, sessionsChanged) => {
    mainWindow?.webContents.send('games:running', running)
    if (sessionsChanged) mainWindow?.webContents.send('library:changed')
    onRunningChanged(running.map((r) => r.id))
  }
)

// ---------------- when you play: game to the front, Game Library out of the way ----------------

const appStartedAt = Date.now()
let runningIds = new Set<string>()
/** Game Library minimized itself for a game, so it should come back when the game closes. */
let minimizedForGame = false
/** Games started with Play in Game Library (they also bring it back when they close). */
const launchedHere = new Set<string>()

function onRunningChanged(ids: string[]): void {
  const now = new Set(ids)
  const started = ids.filter((id) => !runningIds.has(id))
  const ended = [...runningIds].filter((id) => !now.has(id))
  runningIds = now // before reacting: the start handler checks that the game is still running
  for (const id of started) void onGameStarted(id)
  for (const id of ended) void ds4Sessions.gameEnded(id).catch(() => undefined)
  if (ended.length && now.size === 0) onAllGamesClosed(ended)
}

/** Waits for the game's window, brings it to the front, then minimizes Game Library (and launchers). */
async function onGameStarted(id: string): Promise<void> {
  // A game that was already running when Game Library opened isn't "starting": leave the windows alone.
  if (Date.now() - appStartedAt < 8000 && !launchedHere.has(id)) return
  const settings = getSettings()
  if (!settings.minimizeOnPlay && !settings.minimizeStoreLaunchers) return
  // Games can take a while to open their window (launchers, splash screens): keep trying for 90 s.
  const deadline = Date.now() + 90_000
  let inFront = false
  while (Date.now() < deadline && runningIds.has(id)) {
    const pids = tracker.pidsOf(id)
    if (pids.length && (await foreground.process(pids))) {
      inFront = true
      break
    }
    await new Promise((r) => setTimeout(r, 1500))
  }
  if (!inFront) return
  // The game has focus now, so minimizing other windows doesn't hand focus to them.
  if (settings.minimizeStoreLaunchers) void foreground.minimizeApps(['EpicGamesLauncher', 'steamwebhelper'])
  const win = mainWindow
  if (settings.minimizeOnPlay && win && !win.isDestroyed() && !win.isMinimized()) {
    win.minimize()
    minimizedForGame = true
  }
}

/** Back to the home screen when you're done playing (like a console). */
function onAllGamesClosed(ended: string[]): void {
  const cameFromHere = minimizedForGame || ended.some((id) => launchedHere.has(id))
  for (const id of ended) launchedHere.delete(id)
  minimizedForGame = false
  if (!getSettings().returnOnExit || !cameFromHere || !mainWindow) return
  bringToFront()
  mainWindow.webContents.send('app:returnHome')
}

const SONY_VENDOR_ID = 0x054c

/**
 * Lets the Controllers page read raw data from PlayStation controllers (WebHID),
 * which is the only way to get their gyro/accelerometer. Limited to Sony devices.
 */
function allowSonyControllerHid(): void {
  const ses = session.defaultSession
  // Electron allows permissions by default; this handler only needs to add HID to that.
  ses.setPermissionCheckHandler(() => true)
  ses.setDevicePermissionHandler((details) => {
    if (details.deviceType !== 'hid') return false
    return (details.device as { vendorId?: number }).vendorId === SONY_VENDOR_ID
  })
  ses.on('select-hid-device', (event, details, callback) => {
    event.preventDefault()
    callback(details.deviceList.find((d) => d.vendorId === SONY_VENDOR_ID)?.deviceId)
  })
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 880,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#060914',
    title: 'Game Library',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#e8ecf5', height: 40 },
    show: false,
    // Test screenshots (--shot) keep the fixed window size.
    fullscreen: getSettings().fullscreenOnOpen && !shotFile,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })
  mainWindow.once('ready-to-show', () => (shotFile ? mainWindow?.showInactive() : mainWindow?.show()))
  mainWindow.on('closed', () => (mainWindow = null))
  // F11 switches full screen on and off. In full screen, Esc leaves it (and the page never sees that
  // Esc, so it doesn't also go back); in a window, Esc stays the app's "back" key.
  mainWindow.webContents.on('before-input-event', (event, input) => {
    const win = mainWindow
    if (input.type !== 'keyDown' || !win) return
    if (input.key === 'F11') {
      event.preventDefault()
      win.setFullScreen(!win.isFullScreen())
    } else if (input.key === 'Escape' && win.isFullScreen()) {
      event.preventDefault()
      win.setFullScreen(false)
    }
  })
  // "--phone-preview=<player>" (with --shot): screenshot that player's phone controller page at phone size.
  const phonePreview = argValue('phone-preview')
  if (shotFile && phonePreview) {
    setTimeout(async () => {
      const view = await phonePads.view()
      const url = view.slots[Number(phonePreview) - 1]?.url.replace(/^http:\/\/[^/]+/, `http://127.0.0.1:${view.port}`)
      const phone = new BrowserWindow({ width: 844, height: 390, useContentSize: true, show: false })
      await phone.loadURL(url ?? 'about:blank')
      await new Promise((r) => setTimeout(r, 1200))
      const touch = argValue('touch')
      if (touch) await phone.webContents.executeJavaScript(fs.readFileSync(touch, 'utf8'))
      await new Promise((r) => setTimeout(r, 400))
      fs.writeFileSync(shotFile, (await phone.webContents.capturePage()).toPNG())
      app.quit()
    }, Number(argValue('delay') ?? 5000))
    return
  }
  if (shotFile) {
    const win = mainWindow
    win.webContents.once('did-finish-load', () =>
      setTimeout(async () => {
        if (process.argv.includes('--pad-mode')) {
          await win.webContents.executeJavaScript("document.documentElement.classList.add('pad-mode')")
        }
        // "--keys=ArrowRight,ArrowRight" presses keys first (to move the selection), then waits for the art.
        // (Dispatched inside the page: a window shown in the background gets no real key input.)
        const keys = argValue('keys')?.split(',').filter(Boolean) ?? []
        if (keys.length) win.focus() // focus events only fire in a focused window
        for (const key of keys) {
          // "wait:<ms>" pauses; "click:<css selector>" clicks an element instead of pressing a key.
          if (key.startsWith('wait:')) {
            await new Promise((r) => setTimeout(r, Number(key.slice(5))))
            continue
          }
          const js = key.startsWith('click:')
            ? `document.querySelector(${JSON.stringify(key.slice(6))})?.click()`
            : `window.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)} }))`
          await win.webContents.executeJavaScript(js)
          await new Promise((r) => setTimeout(r, 250))
        }
        if (keys.length) await new Promise((r) => setTimeout(r, 2500))
        // "--script=<file.js>" runs a script in the page (it can await) and prints what it returns.
        const script = argValue('script')
        if (script) {
          win.focus()
          console.log(await win.webContents.executeJavaScript(fs.readFileSync(script, 'utf8')))
        }
        fs.writeFileSync(shotFile, (await win.webContents.capturePage()).toPNG())
        app.quit()
      }, Number(argValue('delay') ?? 5000))
    )
  }

  // Links open in the real browser, never inside the app.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url)
    return { action: 'deny' }
  })

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'), { hash: argValue('view') })
  }
}

async function settingsView(): Promise<SettingsView> {
  const account = await resolveSteamAccount(getSettings().steamAccountId64)
  const epic = epicAccount()
  return {
    steamAccountId64: account?.steamId64 ?? null,
    hasSteamApiKey: !!getSecrets().steamApiKey,
    epicSignedIn: !!epic,
    epicDisplayName: epic?.displayName ?? null,
    steamFound: !!(await getSteamPath()),
    epicFound: epicInstalled(),
    ds4Path: await findDs4Path(),
    ds4ForEpic: getSettings().ds4ForEpic,
    fullscreenOnOpen: getSettings().fullscreenOnOpen,
    minimizeOnPlay: getSettings().minimizeOnPlay,
    returnOnExit: getSettings().returnOnExit,
    minimizeStoreLaunchers: getSettings().minimizeStoreLaunchers
  }
}

// ---------------- DS4Windows for Epic games ----------------

/** Shows a message in Game Library (from the main process). */
function notice(text: string, kind: 'ok' | 'error' = 'ok'): void {
  mainWindow?.webContents.send('app:notice', text, kind)
}

const ds4Sessions = new Ds4Sessions({
  isDs4Running,
  startDs4: () => void findDs4Path().then((exe) => exe && startDs4(exe)),
  stopDs4: async () => {
    const exe = await findDs4Path()
    if (exe && (await isDs4Running())) await stopDs4(exe)
  },
  isGameRunning: (id) => runningIds.has(id),
  notice,
  saveGames: saveDs4Games
})

/** If Game Library closes while DS4Windows is on for a game, a small helper closes it after the game. */
function handOffDs4(): void {
  const ids = ds4Sessions.activeGames
  if (!ids.length) return
  const args = ['--ds4-watch', ids.join(',')]
  if (userDataArg) args.push(`--user-data=${userDataArg}`)
  spawn(process.execPath, app.isPackaged ? args : [app.getAppPath(), ...args], { detached: true, stdio: 'ignore' }).unref()
}

function requireGame(id: string): Game {
  const g = findGame(id)
  if (!g) throw new Error('Game not found. Try refreshing the library.')
  return g
}

async function launch(id: string): Promise<ActionResult> {
  const g = requireGame(id)
  const fix = getUserState().games[id]?.controllerFix
  launchedHere.add(id)
  updateGameState(id, (s) => {
    s.lastPlayed = Date.now()
  })

  if (!g.installed) return install(id)
  if (g.store === 'epic' && g.epic && g.ds4Windows) {
    if (await findDs4Path()) {
      const epic = g.epic
      const startedDs4 = await ds4Sessions.play({ id, title: g.title }, () => shell.openExternal(epicUri(epic, 'launch')))
      return {
        ok: true,
        message: startedDs4 ? `Starting ${g.title} with DS4Windows. It closes when you quit the game.` : `Starting ${g.title}… (DS4Windows is already on)`
      }
    }
    await shell.openExternal(epicUri(g.epic, 'launch'))
    return { ok: true, message: `Starting ${g.title} without DS4Windows (not found; set its location in Settings).` }
  }
  if (fix) {
    await shell.openExternal(steamRunUri(fix.shortcutAppId))
    return { ok: true, message: `Starting ${g.title} through Steam…` }
  }
  if (g.store === 'steam' && g.steamAppId) {
    await shell.openExternal(`steam://rungameid/${g.steamAppId}`)
  } else if (g.store === 'epic' && g.epic) {
    await shell.openExternal(epicUri(g.epic, 'launch'))
  } else if (g.store === 'custom' && g.exePath) {
    if (!fs.existsSync(g.exePath)) return { ok: false, message: `File not found: ${g.exePath}` }
    if (/\.exe$/i.test(g.exePath)) {
      spawn(g.exePath, [], { cwd: path.dirname(g.exePath), detached: true, stdio: 'ignore' }).unref()
    } else {
      // Shortcuts and batch files can't be spawned directly; let Windows open them.
      // This is also how Microsoft Store games (e.g. Roblox) are launched, via a Start-menu shortcut.
      const err = await shell.openPath(g.exePath)
      if (err) return { ok: false, message: err }
    }
  } else {
    return { ok: false, message: 'Not sure how to launch this game.' }
  }
  return { ok: true, message: `Starting ${g.title}…` }
}

async function install(id: string): Promise<ActionResult> {
  const g = requireGame(id)
  if (g.store === 'steam' && g.steamAppId) {
    await shell.openExternal(`steam://install/${g.steamAppId}`)
    return { ok: true, message: `Opening the Steam installer for ${g.title}…` }
  }
  if (g.store === 'epic' && g.epic) {
    await shell.openExternal(epicUri(g.epic, 'install'))
    return { ok: true, message: `Opening the Epic Games installer for ${g.title}…` }
  }
  return { ok: false, message: 'This game cannot be installed from here.' }
}

function wrap<A extends unknown[], R>(fn: (...args: A) => Promise<R> | R) {
  return async (_e: Electron.IpcMainInvokeEvent, ...args: A): Promise<R> => fn(...args)
}

function registerIpc(): void {
  ipcMain.handle('library:get', wrap(() => getLibrary()))
  ipcMain.handle(
    'library:refresh',
    wrap(async () => {
      const lib = await refreshLibrary()
      tracker.invalidate() // installs/uninstalls change which folders belong to which game
      return lib
    })
  )
  ipcMain.handle('games:running', wrap(() => tracker.running()))
  ipcMain.handle('game:focus', wrap((id: string) => tracker.focus(id)))
  ipcMain.handle('game:close', wrap((id: string, force: boolean) => tracker.close(id, force)))
  ipcMain.handle('epic:freeGames', wrap(() => getFreeGames()))
  ipcMain.handle('phone:get', wrap(() => phonePads.view()))
  ipcMain.handle(
    'phone:setEnabled',
    wrap(async (on: boolean) => {
      await phonePads.setEnabled(on)
      return phonePads.view()
    })
  )
  ipcMain.handle(
    'phone:resetLink',
    wrap((slot: number) => {
      phonePads.resetLink(slot)
      return phonePads.view()
    })
  )
  ipcMain.handle(
    'phone:disconnect',
    wrap((slot: number) => {
      phonePads.disconnect(slot)
      return phonePads.view()
    })
  )
  ipcMain.handle(
    'phone:setType',
    wrap((type: 'auto' | 'ds4' | 'x360') => {
      phonePads.setPadType(type)
      return phonePads.view()
    })
  )
  ipcMain.handle(
    'phone:allowFirewall',
    wrap(async () => {
      await phonePads.allowFirewall()
      return phonePads.view()
    })
  )
  ipcMain.handle('game:launch', wrap((id: string) => launch(id).catch((e: Error) => ({ ok: false, message: e.message }))))
  ipcMain.handle('game:install', wrap((id: string) => install(id).catch((e: Error) => ({ ok: false, message: e.message }))))
  ipcMain.handle(
    'game:openFolder',
    wrap(async (id: string): Promise<ActionResult> => {
      const g = requireGame(id)
      const dir = g.installPath ?? (g.exePath ? path.dirname(g.exePath) : undefined)
      if (!dir || !fs.existsSync(dir)) return { ok: false, message: 'Install folder not found.' }
      const err = await shell.openPath(dir)
      return err ? { ok: false, message: err } : { ok: true }
    })
  )
  ipcMain.handle(
    'game:toggleFavorite',
    wrap((id: string) => {
      updateGameState(id, (s) => {
        s.favorite = !s.favorite
      })
      return getLibrary()
    })
  )
  ipcMain.handle(
    'game:addCustom',
    wrap(async () => {
      const r = await dialog.showOpenDialog(mainWindow!, {
        title: 'Choose a game to add',
        filters: [{ name: 'Programs', extensions: ['exe', 'lnk', 'bat'] }],
        properties: ['openFile']
      })
      if (r.canceled || !r.filePaths[0]) return getLibrary()
      const exePath = r.filePaths[0]
      const state = getUserState()
      if (!state.customGames.some((g) => g.exePath?.toLowerCase() === exePath.toLowerCase())) {
        state.customGames.push({
          id: `custom:${randomUUID()}`,
          store: 'custom',
          title: path.basename(exePath).replace(/\.(exe|lnk|bat)$/i, ''),
          installed: true,
          exePath,
          installPath: path.dirname(exePath),
          covers: [],
          favorite: false,
          ds4Windows: false,
          steamShortcut: false
        })
        saveUserState(state)
        tracker.invalidate()
      }
      return getLibrary()
    })
  )
  ipcMain.handle(
    'game:removeCustom',
    wrap((id: string) => {
      const state = getUserState()
      state.customGames = state.customGames.filter((g) => g.id !== id)
      delete state.games[id]
      saveUserState(state)
      tracker.invalidate()
      return getLibrary()
    })
  )
  ipcMain.handle(
    'game:setControllerFix',
    wrap(async (id: string, enabled: boolean, restartSteam: boolean) => {
      try {
        return await setControllerFix(requireGame(id), getUserState().games[id]?.controllerFix, enabled, restartSteam)
      } catch (e) {
        return { ok: false, message: (e as Error).message }
      }
    })
  )
  ipcMain.handle(
    'game:setDs4',
    wrap((id: string, enabled: boolean) => {
      updateGameState(id, (s) => {
        s.ds4 = enabled
      })
      return getLibrary()
    })
  )
  ipcMain.handle(
    'settings:setToggle',
    wrap((key: ToggleSetting, on: boolean) => {
      const toggles: ToggleSetting[] = ['fullscreenOnOpen', 'minimizeOnPlay', 'returnOnExit', 'minimizeStoreLaunchers']
      if (!toggles.includes(key)) throw new Error('Unknown setting')
      saveSettings({ ...getSettings(), [key]: !!on })
      // Apply the screen setting right away instead of waiting for the next start.
      if (key === 'fullscreenOnOpen') mainWindow?.setFullScreen(!!on)
      return settingsView()
    })
  )
  ipcMain.handle(
    'ds4:setForEpic',
    wrap((enabled: boolean) => {
      saveSettings({ ...getSettings(), ds4ForEpic: enabled })
      return settingsView()
    })
  )
  ipcMain.handle(
    'ds4:browse',
    wrap(async () => {
      const r = await dialog.showOpenDialog(mainWindow!, {
        title: 'Find DS4Windows.exe',
        filters: [{ name: 'DS4Windows', extensions: ['exe'] }],
        properties: ['openFile']
      })
      if (!r.canceled && r.filePaths[0]) setDs4Path(r.filePaths[0])
      return settingsView()
    })
  )
  ipcMain.handle('ds4:isRunning', wrap(() => isDs4Running()))
  ipcMain.handle(
    'ds4:close',
    wrap(async (): Promise<ActionResult> => {
      const exe = await findDs4Path()
      if (!exe) return { ok: false, message: 'DS4Windows not found.' }
      await stopDs4(exe)
      return { ok: true, message: 'DS4Windows closed.' }
    })
  )
  ipcMain.handle('settings:get', wrap(() => settingsView()))
  ipcMain.handle('steam:accounts', wrap(() => getSteamAccounts()))
  ipcMain.handle(
    'steam:setAccount',
    wrap((steamId64: string) => {
      saveSettings({ ...getSettings(), steamAccountId64: steamId64 })
      return settingsView()
    })
  )
  ipcMain.handle(
    'steam:setApiKey',
    wrap((key: string) => {
      const s = getSecrets()
      const trimmed = key.trim()
      if (trimmed) s.steamApiKey = trimmed
      else delete s.steamApiKey
      saveSecrets(s)
      return settingsView()
    })
  )
  ipcMain.handle(
    'epic:signIn',
    wrap(async (): Promise<ActionResult> => {
      try {
        const name = await epicSignIn(mainWindow)
        return { ok: true, message: `Signed in to Epic as ${name}.` }
      } catch (e) {
        return { ok: false, message: (e as Error).message }
      }
    })
  )
  ipcMain.handle(
    'epic:signOut',
    wrap(() => {
      epicSignOut()
      return settingsView()
    })
  )
  ipcMain.handle(
    'shell:openExternal',
    wrap(async (url: string) => {
      if (/^https:\/\//i.test(url)) await shell.openExternal(url)
    })
  )
}
