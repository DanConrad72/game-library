// Local persistence in the app's userData folder.
// Secrets (Steam API key, Epic tokens) are encrypted with Windows DPAPI via safeStorage.

import { app, safeStorage } from 'electron'
import fs from 'fs'
import path from 'path'
import type { Game } from '../shared/types'

function file(name: string): string {
  return path.join(app.getPath('userData'), name)
}

function readJson<T>(name: string, fallback: T): T {
  try {
    return { ...fallback, ...JSON.parse(fs.readFileSync(file(name), 'utf8')) }
  } catch {
    return fallback
  }
}

function writeJson(name: string, data: unknown): void {
  const target = file(name)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const tmp = target + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2))
  fs.renameSync(tmp, target)
}

// ---------- settings ----------
export interface Settings {
  steamAccountId64: string | null
  /** Location of DS4Windows.exe */
  ds4Path: string | null
  /** Turn PS4 controller support on automatically for Epic games (can be overridden per game) */
  ds4ForEpic: boolean
  /** What turns a PS4 controller into an Xbox one: Game Library itself, or DS4Windows */
  controllerEngine: 'builtin' | 'ds4windows'
  /** Open Game Library in full screen (Esc leaves it, F11 switches any time) */
  fullscreenOnOpen: boolean
  /** When a game's window opens: bring it to the front and minimize Game Library */
  minimizeOnPlay: boolean
  /** When the game closes: bring Game Library back to its home screen */
  returnOnExit: boolean
  /** Also minimize the Steam / Epic Games launcher windows when a game starts */
  minimizeStoreLaunchers: boolean
  /** Start the Epic Games launcher quietly with Game Library, so Epic games don't wait for it to open (and update) */
  warmEpic: boolean
  /** PS4 light bar colour per controller number (#rrggbb, full brightness) */
  lightColors: string[]
  /** How bright the light bar is */
  lightBrightness: 'off' | 'low' | 'medium' | 'high'
}
export const getSettings = (): Settings =>
  readJson<Settings>('settings.json', {
    steamAccountId64: null,
    ds4Path: null,
    ds4ForEpic: true,
    controllerEngine: 'builtin',
    fullscreenOnOpen: true,
    minimizeOnPlay: true,
    returnOnExit: true,
    minimizeStoreLaunchers: false,
    warmEpic: true,
    lightColors: [],
    lightBrightness: 'medium'
  })
export const saveSettings = (s: Settings): void => writeJson('settings.json', s)

// ---------- per-game user state ----------
export interface ControllerFixState {
  shortcutAppId: number // unsigned 32-bit Steam shortcut id
  steamAccountId: string // 32-bit account id (userdata folder name)
}
export interface GameState {
  favorite?: boolean
  lastPlayed?: number
  /** Older Steam-shortcut controller fix (kept so it can be removed) */
  controllerFix?: ControllerFixState
  /** Per-game DS4Windows choice; undefined = follow the Settings default */
  ds4?: boolean
  /** Play sessions Game Library saw: [start, end] in ms (most recent last) */
  sessions?: [number, number][]
}
export interface UserState {
  games: Record<string, GameState>
  customGames: Game[]
  /** Epic games Game Library turned DS4Windows on for (it closes DS4Windows when they've all ended) */
  ds4Games?: string[]
}
export const getUserState = (): UserState => readJson<UserState>('state.json', { games: {}, customGames: [] })
export const saveUserState = (s: UserState): void => writeJson('state.json', s)

export function updateGameState(id: string, fn: (g: GameState) => void): void {
  const s = getUserState()
  const g = s.games[id] ?? {}
  fn(g)
  s.games[id] = g
  saveUserState(s)
}

// ---------- cached library (so the app opens instantly) ----------
export interface LibraryCache {
  games: Game[]
  lastSync: number | null
  warnings: string[]
}
export const getLibraryCache = (): LibraryCache =>
  readJson<LibraryCache>('library.json', { games: [], lastSync: null, warnings: [] })
export const saveLibraryCache = (c: LibraryCache): void => writeJson('library.json', c)

// ---------- generic JSON cache ----------
export const readCache = <T>(name: string, fallback: T): T => readJson(name, fallback)
export const writeCache = (name: string, data: unknown): void => writeJson(name, data)

// ---------- secrets ----------
export interface EpicTokens {
  accessToken: string
  accessExpires: number
  refreshToken: string
  refreshExpires: number
  accountId: string
  displayName: string
}
export interface Secrets {
  steamApiKey?: string
  epic?: EpicTokens
}

export function getSecrets(): Secrets {
  try {
    const raw = fs.readFileSync(file('secrets.bin'))
    if (!safeStorage.isEncryptionAvailable()) return {}
    return JSON.parse(safeStorage.decryptString(raw))
  } catch {
    return {}
  }
}

export function saveSecrets(s: Secrets): void {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('Windows encryption is unavailable, so secrets cannot be stored safely.')
  }
  fs.mkdirSync(app.getPath('userData'), { recursive: true })
  fs.writeFileSync(file('secrets.bin'), safeStorage.encryptString(JSON.stringify(s)))
}
