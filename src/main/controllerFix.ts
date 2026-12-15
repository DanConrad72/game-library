// Controller fix: route a non-Steam game through Steam so Steam Input applies.
//
// Steam Input turns any controller (PS4, PS5, Switch, Xbox...) into an Xbox
// controller, and can map buttons to keyboard/mouse for games that have no
// controller support at all. Steam only does this for games it starts itself,
// so we add the game to Steam as a "non-Steam game" shortcut.
//
// For Epic games the shortcut points at this app in "--launch" mode, which asks
// Epic for a one-time login code and starts the game's .exe directly. That keeps
// the game inside Steam's process tree. (Launching through the Epic launcher
// would make the game a child of the launcher, outside Steam's reach.)

import { app, dialog, shell } from 'electron'
import { execFile, spawn } from 'child_process'
import fs from 'fs'
import path from 'path'
import { promisify } from 'util'
import type { ControllerFixResult, Game } from '../shared/types'
import { int, map, mapGet, readBinVdf, str, writeBinVdf, type BinNode } from './binvdf'
import { epicLaunchArgs, epicUri, findEpicManifest } from './epic'
import { getSteamPath, isSteamRunning, resolveSteamAccount, shutdownSteam, startSteam } from './steam'
import { getSettings, updateGameState, type ControllerFixState } from './store'

const execFileAsync = promisify(execFile)
const SHORTCUT_TAG = 'Game Library'

// ---------- Steam shortcut ids ----------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(s: string): number {
  let c = 0xffffffff
  for (const b of Buffer.from(s, 'utf8')) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** Same scheme Steam uses for non-Steam shortcut ids. */
export function shortcutAppId(exe: string, name: string): number {
  return (crc32(exe + name) | 0x80000000) >>> 0
}

export function steamRunUri(shortcutId: number): string {
  return `steam://rungameid/${(BigInt(shortcutId) << 32n) | 0x02000000n}`
}

// ---------- shortcut target ----------

function quote(s: string): string {
  return `"${s}"`
}

/** The command Steam should run for this game. */
function shortcutTarget(game: Game): { exe: string; startDir: string; options: string; icon: string } {
  if (game.store === 'epic' && game.epic) {
    const launchArg = `--launch ${quote(`epic:${game.epic.appName}`)}`
    // Packaged: GameLibrary.exe --launch ...   Dev: electron.exe <project> --launch ...
    const options = app.isPackaged ? launchArg : `${quote(app.getAppPath())} ${launchArg}`
    return {
      exe: quote(process.execPath),
      startDir: quote(path.dirname(process.execPath)),
      options,
      icon: game.exePath ?? ''
    }
  }
  if (game.store === 'custom' && game.exePath) {
    return { exe: quote(game.exePath), startDir: quote(path.dirname(game.exePath)), options: '', icon: game.exePath }
  }
  throw new Error('This game cannot use the controller fix.')
}

// ---------- shortcuts.vdf ----------

function shortcutsFile(steamPath: string, accountId: string): string {
  return path.join(steamPath, 'userdata', accountId, 'config', 'shortcuts.vdf')
}

function loadShortcuts(file: string): BinNode {
  if (!fs.existsSync(file)) return map([['shortcuts', map([])]])
  const root = readBinVdf(fs.readFileSync(file))
  if (!mapGet(root, 'shortcuts') && root.type === 'map') root.entries.push(['shortcuts', map([])])
  return root
}

function entryAppId(entry: BinNode): number | undefined {
  const v = mapGet(entry, 'appid')
  return v?.type === 'int' ? v.value >>> 0 : undefined
}

function writeShortcuts(file: string, root: BinNode, mutate: (list: [string, BinNode][]) => [string, BinNode][]): void {
  const shortcuts = mapGet(root, 'shortcuts')
  if (!shortcuts || shortcuts.type !== 'map') throw new Error('shortcuts.vdf has an unexpected layout.')
  // Steam numbers entries "0", "1", ... so renumber after changes.
  shortcuts.entries = mutate(shortcuts.entries).map(([, node], i) => [String(i), node])
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const backup = file + '.gamelibrary-backup'
  if (fs.existsSync(file) && !fs.existsSync(backup)) fs.copyFileSync(file, backup)
  fs.writeFileSync(file, writeBinVdf(root))
}

function buildEntry(id: number, name: string, t: ReturnType<typeof shortcutTarget>): BinNode {
  return map([
    ['appid', int(id | 0)],
    ['AppName', str(name)],
    ['Exe', str(t.exe)],
    ['StartDir', str(t.startDir)],
    ['icon', str(t.icon)],
    ['ShortcutPath', str('')],
    ['LaunchOptions', str(t.options)],
    ['IsHidden', int(0)],
    ['AllowDesktopConfig', int(1)],
    ['AllowOverlay', int(1)],
    ['OpenVR', int(0)],
    ['Devkit', int(0)],
    ['DevkitGameID', str('')],
    ['DevkitOverrideAppID', int(0)],
    ['LastPlayTime', int(0)],
    ['FlatpakAppID', str('')],
    ['tags', map([['0', str(SHORTCUT_TAG)]])]
  ])
}

export async function setControllerFix(
  game: Game,
  current: ControllerFixState | undefined,
  enabled: boolean,
  restartSteam: boolean
): Promise<ControllerFixResult> {
  if (game.store === 'steam') {
    return { ok: false, message: 'Steam games already get Steam Input. Nothing to do.' }
  }
  if (enabled && !game.installed) {
    return { ok: false, message: 'Install the game first, then turn on the controller fix.' }
  }
  const steamPath = await getSteamPath()
  if (!steamPath) return { ok: false, message: 'Steam is not installed. The controller fix needs Steam (it is free).' }
  const account = await resolveSteamAccount(getSettings().steamAccountId64)
  if (!account) return { ok: false, message: 'Sign in to Steam once so it creates your user folder, then try again.' }

  const wasRunning = await isSteamRunning()
  if (wasRunning && !restartSteam) {
    return {
      ok: false,
      needsSteamRestart: true,
      message: 'Steam needs to close briefly so the shortcut can be saved. It will reopen automatically.'
    }
  }
  if (wasRunning) await shutdownSteam()

  try {
    // Remove the old shortcut from whichever account it was added to.
    if (current) {
      const oldFile = shortcutsFile(steamPath, current.steamAccountId)
      if (fs.existsSync(oldFile)) {
        writeShortcuts(oldFile, loadShortcuts(oldFile), (list) =>
          list.filter(([, e]) => entryAppId(e) !== current.shortcutAppId)
        )
      }
    }

    let state: ControllerFixState | undefined
    if (enabled) {
      const target = shortcutTarget(game)
      const id = shortcutAppId(target.exe, game.title)
      const file = shortcutsFile(steamPath, account.accountId)
      writeShortcuts(file, loadShortcuts(file), (list) => [
        ...list.filter(([, e]) => entryAppId(e) !== id),
        ['new', buildEntry(id, game.title, target)]
      ])
      state = { shortcutAppId: id, steamAccountId: account.accountId }
    }
    updateGameState(game.id, (g) => {
      g.controllerFix = state
    })
  } finally {
    if (wasRunning) await startSteam()
  }

  return {
    ok: true,
    message: enabled
      ? `Added "${game.title}" to Steam (account: ${account.personaName}). Press Play here and Steam will handle your controller.`
      : `Removed "${game.title}" from Steam. It will launch normally again.`
  }
}

// ---------- "--launch" helper mode ----------

/** Parses "--launch <target>" from the command line. */
export function getLaunchTarget(argv: string[]): string | null {
  const i = argv.indexOf('--launch')
  return i >= 0 && argv[i + 1] ? argv[i + 1] : null
}

export function listExeNames(dir: string, depth = 3): Set<string> {
  const names = new Set<string>()
  const walk = (d: string, level: number): void => {
    let entries: fs.Dirent[] = []
    try {
      entries = fs.readdirSync(d, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (e.isFile() && e.name.toLowerCase().endsWith('.exe')) names.add(e.name.toLowerCase())
      else if (e.isDirectory() && level < depth) walk(path.join(d, e.name), level + 1)
    }
  }
  walk(dir, 0)
  return names
}

export async function anyRunning(exeNames: Set<string>): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync('tasklist', ['/FO', 'CSV', '/NH'], { windowsHide: true, maxBuffer: 8 << 20 })
    return stdout.split(/\r?\n/).some((line) => exeNames.has((line.split('","')[0] ?? '').replace(/^"/, '').toLowerCase()))
  } catch {
    return false
  }
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/**
 * Runs when Steam starts this app with "--launch epic:<appName>".
 * Starts the game and stays alive while it runs, so Steam keeps Steam Input active.
 */
export async function runLaunchHelper(target: string): Promise<void> {
  const [kind, appName] = [target.slice(0, target.indexOf(':')), target.slice(target.indexOf(':') + 1)]
  if (kind !== 'epic') throw new Error(`Unknown launch target: ${target}`)
  const m = findEpicManifest(appName)
  if (!m) throw new Error('This Epic game is no longer installed.')

  const args = await epicLaunchArgs(m).catch(() => null)
  if (!args) {
    await dialog.showMessageBox({
      type: 'warning',
      title: 'Game Library',
      message: 'Sign in to Epic in Game Library for the controller fix',
      detail:
        'The game will open through the Epic launcher instead, so Steam may not be able to control it. ' +
        'Open Game Library > Settings > Sign in to Epic Games, then launch again.'
    })
    await shell.openExternal(epicUri({ namespace: m.CatalogNamespace, catalogItemId: m.CatalogItemId, appName }, 'launch'))
    await sleep(30_000)
    return
  }

  const exe = path.join(m.InstallLocation, m.LaunchExecutable)
  const extra = (m.LaunchCommand ?? '').split(' ').filter(Boolean)
  const started = Date.now()
  updateGameState(`epic:${appName}`, (g) => {
    g.lastPlayed = started
  })

  await new Promise<void>((resolve, reject) => {
    const child = spawn(exe, [...extra, ...args], { cwd: path.dirname(exe), stdio: 'ignore', windowsHide: false })
    child.on('error', reject)
    child.on('exit', () => resolve())
  })

  // Some games start through a separate launcher (e.g. Rockstar) and the first
  // process exits early. Keep running while anything from the game folder runs.
  const exeNames = listExeNames(m.InstallLocation)
  let idleChecks = 0
  while (idleChecks < 3) {
    await sleep(5000)
    if (await anyRunning(exeNames)) idleChecks = 0
    else if (Date.now() - started > 60_000) idleChecks++
  }
}
