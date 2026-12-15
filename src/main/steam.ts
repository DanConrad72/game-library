// Steam: find the install, installed games, signed-in accounts and owned games.

import { execFile, spawn } from 'child_process'
import fs from 'fs'
import path from 'path'
import { promisify } from 'util'
import type { Game, SteamAccount } from '../shared/types'
import { getCI, getStr, parseVdf, type VdfObject } from './vdf'

const execFileAsync = promisify(execFile)
const STEAM_ID64_BASE = 76561197960265728n

/** App IDs / names that are tools, not games. */
const NON_GAME_IDS = new Set([228980, 1070560, 1391110, 1628350, 1493710, 2180100, 1161040])
const NON_GAME_NAME = /redistributable|steamworks common|proton|steam linux runtime|steamvr|dedicated server|soundtrack/i

let cachedSteamPath: string | null | undefined

async function readRegistry(key: string, value: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('reg', ['query', key, '/v', value], { windowsHide: true })
    const m = stdout.match(new RegExp(`${value}\\s+REG_\\w+\\s+(.+)`))
    return m ? m[1].trim() : null
  } catch {
    return null
  }
}

export async function getSteamPath(): Promise<string | null> {
  if (cachedSteamPath !== undefined) return cachedSteamPath
  const candidates = [
    await readRegistry('HKCU\\Software\\Valve\\Steam', 'SteamPath'),
    await readRegistry('HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath'),
    'C:\\Program Files (x86)\\Steam'
  ]
  cachedSteamPath = null
  for (const c of candidates) {
    if (c && fs.existsSync(path.join(c, 'steam.exe'))) {
      cachedSteamPath = path.normalize(c)
      break
    }
  }
  return cachedSteamPath
}

function readVdfFile(p: string): VdfObject | null {
  try {
    return parseVdf(fs.readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}

export function steamCovers(appId: number): string[] {
  const base = `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}`
  return [`${base}/library_600x900_2x.jpg`, `${base}/library_600x900.jpg`, `${base}/header.jpg`]
}

export function isNonGame(appId: number, name: string): boolean {
  return NON_GAME_IDS.has(appId) || NON_GAME_NAME.test(name)
}

export async function getSteamAccounts(): Promise<SteamAccount[]> {
  const steam = await getSteamPath()
  if (!steam) return []
  const vdf = readVdfFile(path.join(steam, 'config', 'loginusers.vdf'))
  const users = getCI(vdf, 'users')
  if (!users || typeof users !== 'object') return []
  const list = Object.entries(users as VdfObject).map(([id64, u]) => ({
    steamId64: id64,
    accountId: (BigInt(id64) - STEAM_ID64_BASE).toString(),
    personaName: getStr(u, 'PersonaName') ?? id64,
    mostRecent: getStr(u, 'MostRecent') === '1',
    timestamp: Number(getStr(u, 'Timestamp') ?? 0)
  }))
  // If Steam didn't flag one as most recent, use the latest login time.
  if (list.length && !list.some((a) => a.mostRecent)) {
    list.reduce((a, b) => (b.timestamp > a.timestamp ? b : a)).mostRecent = true
  }
  return list.map(({ timestamp: _t, ...a }) => a)
}

export async function resolveSteamAccount(preferredId64: string | null): Promise<SteamAccount | null> {
  const accounts = await getSteamAccounts()
  return (
    accounts.find((a) => a.steamId64 === preferredId64) ??
    accounts.find((a) => a.mostRecent) ??
    accounts[0] ??
    null
  )
}

/** Playtime and last-played times Steam keeps locally for one account. */
function readLocalPlaytime(steam: string, accountId: string): Map<number, { minutes: number; lastPlayed: number }> {
  const out = new Map<number, { minutes: number; lastPlayed: number }>()
  const vdf = readVdfFile(path.join(steam, 'userdata', accountId, 'config', 'localconfig.vdf'))
  const apps = getCI(vdf, 'UserLocalConfigStore', 'Software', 'Valve', 'Steam', 'apps')
  if (!apps || typeof apps !== 'object') return out
  for (const [id, data] of Object.entries(apps as VdfObject)) {
    const minutes = Number(getStr(data, 'Playtime') ?? 0)
    const lastPlayed = Number(getStr(data, 'LastPlayed') ?? 0) * 1000
    if (minutes || lastPlayed) out.set(Number(id), { minutes, lastPlayed })
  }
  return out
}

export async function scanSteamInstalled(accountId: string | null): Promise<Game[]> {
  const steam = await getSteamPath()
  if (!steam) return []
  const libFile = readVdfFile(path.join(steam, 'steamapps', 'libraryfolders.vdf'))
  const folders = getCI(libFile, 'libraryfolders')
  // Keyed by lower-case path: Windows paths are case-insensitive and Steam reports them inconsistently.
  const libraries = new Map<string, string>([[steam.toLowerCase(), steam]])
  if (folders && typeof folders === 'object') {
    for (const entry of Object.values(folders as VdfObject)) {
      const p = typeof entry === 'string' ? entry : getStr(entry, 'path')
      if (p) libraries.set(path.normalize(p).toLowerCase(), path.normalize(p))
    }
  }
  const libraryPaths = libraries.values()

  const playtime = accountId ? readLocalPlaytime(steam, accountId) : new Map()
  const games: Game[] = []
  for (const lib of libraryPaths) {
    const appsDir = path.join(lib, 'steamapps')
    let files: string[] = []
    try {
      files = fs.readdirSync(appsDir).filter((f) => /^appmanifest_\d+\.acf$/.test(f))
    } catch {
      continue
    }
    for (const f of files) {
      const acf = readVdfFile(path.join(appsDir, f))
      const state = getCI(acf, 'AppState')
      const appId = Number(getStr(state, 'appid'))
      const name = getStr(state, 'name') ?? `Steam app ${appId}`
      if (!appId || isNonGame(appId, name)) continue
      const installDir = getStr(state, 'installdir')
      const pt = playtime.get(appId)
      games.push({
        id: `steam:${appId}`,
        store: 'steam',
        title: name,
        installed: true,
        installPath: installDir ? path.join(appsDir, 'common', installDir) : undefined,
        sizeBytes: Number(getStr(state, 'SizeOnDisk') ?? 0) || undefined,
        covers: steamCovers(appId),
        heroes: steamHeroes(appId),
        steamAppId: appId,
        playtimeMinutes: pt?.minutes,
        lastPlayed: pt?.lastPlayed || undefined,
        favorite: false,
        ds4Windows: false,
        steamShortcut: false
      })
    }
  }
  return games
}

interface OwnedGameResponse {
  response?: {
    game_count?: number
    games?: { appid: number; name?: string; playtime_forever?: number; rtime_last_played?: number }[]
  }
}

/** Every game the account owns, via the official Steam Web API. */
export async function fetchSteamOwned(apiKey: string, steamId64: string): Promise<Game[]> {
  const url =
    'https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/' +
    `?key=${encodeURIComponent(apiKey)}&steamid=${steamId64}&include_appinfo=1&include_played_free_games=1&format=json`
  const res = await fetch(url)
  if (res.status === 401 || res.status === 403) throw new Error('Steam rejected the Web API key. Check it in Settings.')
  if (!res.ok) throw new Error(`Steam Web API returned HTTP ${res.status}.`)
  const data = (await res.json()) as OwnedGameResponse
  if (!data.response || data.response.games === undefined) {
    throw new Error(
      'Steam returned no owned games. In Steam, open your profile > Edit Profile > Privacy Settings and set "Game details" to Public, then refresh.'
    )
  }
  return data.response.games
    .filter((g) => !isNonGame(g.appid, g.name ?? ''))
    .map((g) => ({
      id: `steam:${g.appid}`,
      store: 'steam' as const,
      title: g.name ?? `Steam app ${g.appid}`,
      installed: false,
      covers: steamCovers(g.appid),
      heroes: steamHeroes(g.appid),
      steamAppId: g.appid,
      playtimeMinutes: g.playtime_forever || undefined,
      lastPlayed: g.rtime_last_played ? g.rtime_last_played * 1000 : undefined,
      favorite: false,
      ds4Windows: false,
      steamShortcut: false
    }))
}

export async function isSteamRunning(): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync('tasklist', ['/FI', 'IMAGENAME eq steam.exe', '/NH'], { windowsHide: true })
    return /steam\.exe/i.test(stdout)
  } catch {
    return false
  }
}

/** Closes Steam cleanly and waits for it to exit (Steam rewrites shortcuts.vdf on exit). */
export async function shutdownSteam(): Promise<void> {
  const steam = await getSteamPath()
  if (!steam) throw new Error('Steam is not installed.')
  spawn(path.join(steam, 'steam.exe'), ['-shutdown'], { detached: true, stdio: 'ignore' }).unref()
  const deadline = Date.now() + 45_000
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1000))
    if (!(await isSteamRunning())) {
      await new Promise((r) => setTimeout(r, 1500)) // let it finish writing files
      return
    }
  }
  throw new Error('Steam did not close within 45 seconds. Close it from the system tray and try again.')
}

export async function startSteam(): Promise<void> {
  const steam = await getSteamPath()
  if (!steam) return
  const child = spawn(path.join(steam, 'steam.exe'), [], { detached: true, stdio: 'ignore' })
  child.unref()
}

/** Wide background art: Steam's library hero, falling back to the store header. */
export function steamHeroes(appId: number): string[] {
  const base = `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}`
  return [`${base}/library_hero.jpg`, `${base}/header.jpg`]
}
