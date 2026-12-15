// Builds the unified library: installed + owned games from Steam and Epic, plus custom games.

import type { Game, LibraryData, WeekStats } from '../shared/types'
import { epicCovers, epicHeroes, fetchEpicOwned, getCatalogItems, scanEpicInstalled, type CatalogCache } from './epic'
import { fetchSteamOwned, resolveSteamAccount, scanSteamInstalled } from './steam'
import { getLibraryCache, getSecrets, getSettings, getUserState, saveLibraryCache } from './store'

/** Applies favorites, last-played times and controller-fix state on top of scanned games. */
export function withUserState(games: Game[]): Game[] {
  const state = getUserState()
  const { ds4ForEpic } = getSettings()
  const all = [...games.filter((g) => g.store !== 'custom'), ...state.customGames]
  const weekStart = Date.now() - 7 * 86_400_000
  return all
    .map((g) => {
      const s = state.games[g.id] ?? {}
      const sessions = s.sessions ?? []
      const tracked = Math.round(sessions.reduce((sum, [a, b]) => sum + (b - a), 0) / 60_000)
      const week = Math.round(sessions.reduce((sum, [a, b]) => sum + Math.max(0, b - Math.max(a, weekStart)), 0) / 60_000)
      return {
        ...g,
        favorite: !!s.favorite,
        ds4Windows: g.store === 'epic' && (s.ds4 ?? ds4ForEpic),
        steamShortcut: !!s.controllerFix,
        lastPlayed: Math.max(g.lastPlayed ?? 0, s.lastPlayed ?? 0) || undefined,
        trackedMinutes: tracked || undefined,
        weekMinutes: week || undefined,
        // Steam reports its own (complete) total; elsewhere, Game Library's tracking is the record.
        playtimeMinutes: Math.max(g.playtimeMinutes ?? 0, tracked) || undefined
      }
    })
    .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }))
}

export function getLibrary(): LibraryData {
  const cache = getLibraryCache()
  return { ...cache, games: withUserState(cache.games), week: weekStats() }
}

/** Play time per day over the last 7 days, from tracked sessions. */
export function weekStats(): WeekStats {
  const state = getUserState()
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const dayStart = (i: number): number => today.getTime() - (6 - i) * 86_400_000
  const days = [0, 0, 0, 0, 0, 0, 0]
  let sessions = 0
  let top: { id: string; ms: number } | null = null
  for (const [id, s] of Object.entries(state.games)) {
    let gameMs = 0
    for (const [a, b] of s.sessions ?? []) {
      if (b < dayStart(0)) continue
      sessions++
      for (let i = 0; i < 7; i++) {
        const from = Math.max(a, dayStart(i))
        const to = Math.min(b, dayStart(i) + 86_400_000)
        if (to > from) {
          days[i] += to - from
          gameMs += to - from
        }
      }
    }
    if (gameMs > 0 && (!top || gameMs > top.ms)) top = { id, ms: gameMs }
  }
  const minutes = days.map((ms) => Math.round(ms / 60_000))
  return { minutes: minutes.reduce((a, b) => a + b, 0), sessions, days: minutes, topGameId: top?.id ?? null }
}

/** Merges an installed entry with an owned entry for the same game. */
function merge(installed: Game, owned: Game | undefined): Game {
  if (!owned) return installed
  return {
    ...owned,
    ...installed,
    covers: installed.covers.length ? installed.covers : owned.covers,
    heroes: installed.heroes?.length ? installed.heroes : owned.heroes,
    playtimeMinutes: Math.max(installed.playtimeMinutes ?? 0, owned.playtimeMinutes ?? 0) || undefined,
    lastPlayed: Math.max(installed.lastPlayed ?? 0, owned.lastPlayed ?? 0) || undefined
  }
}

export async function refreshLibrary(): Promise<LibraryData> {
  const warnings: string[] = []
  const settings = getSettings()
  const secrets = getSecrets()
  const account = await resolveSteamAccount(settings.steamAccountId64)

  const [steamInstalled, steamOwned, epicOwned] = await Promise.all([
    scanSteamInstalled(account?.accountId ?? null).catch((e: Error) => {
      warnings.push(`Steam scan failed: ${e.message}`)
      return [] as Game[]
    }),
    secrets.steamApiKey && account
      ? fetchSteamOwned(secrets.steamApiKey, account.steamId64).catch((e: Error) => {
          warnings.push(e.message)
          return [] as Game[]
        })
      : Promise.resolve([] as Game[]),
    fetchEpicOwned().catch((e: Error) => {
      warnings.push(`Epic library: ${e.message}`)
      return [] as Game[]
    })
  ])

  const epicInstalled = scanEpicInstalled()
  // Cover art for installed Epic games (works even when not signed in).
  if (epicInstalled.length) {
    const catalog = await getCatalogItems(epicInstalled.map((g) => g.epic!)).catch(() => ({}) as CatalogCache)
    for (const g of epicInstalled) {
      const item = catalog[`${g.epic!.namespace}:${g.epic!.catalogItemId}`]
      g.covers = epicCovers(item)
      g.heroes = epicHeroes(item)
    }
  }

  const byId = new Map<string, Game>()
  for (const g of [...steamOwned, ...epicOwned]) byId.set(g.id, g)
  for (const g of [...steamInstalled, ...epicInstalled]) byId.set(g.id, merge(g, byId.get(g.id)))

  if (!secrets.steamApiKey) warnings.push('steam-key-missing')
  if (!secrets.epic) warnings.push('epic-signed-out')

  const cache = { games: [...byId.values()], lastSync: Date.now(), warnings }
  saveLibraryCache(cache)
  return { ...cache, games: withUserState(cache.games), week: weekStats() }
}

export function findGame(id: string): Game | undefined {
  return getLibrary().games.find((g) => g.id === id)
}
