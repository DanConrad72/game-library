// Artwork and text helpers shared by the home screen, library and game page.
import type { Game } from '../../shared/types'

export const STORE_NAME = { steam: 'Steam', epic: 'Epic Games', custom: 'Added by you' } as const

/** Wide background art to try in order (falls back to the cover art). */
export function heroArt(g: Game): string[] {
  const list = [...(g.heroes ?? [])]
  // Older library caches predate hero art; Steam's URL can be derived from the app id.
  if (!list.length && g.steamAppId) {
    const base = `https://cdn.cloudflare.steamstatic.com/steam/apps/${g.steamAppId}`
    list.push(`${base}/library_hero.jpg`, `${base}/header.jpg`)
  }
  return list
}

export function formatBytes(n?: number): string | null {
  if (!n) return null
  const gb = n / 1024 ** 3
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${(n / 1024 ** 2).toFixed(0)} MB`
}

export function formatPlaytime(min?: number): string | null {
  if (!min) return null
  return min < 60 ? `${min} min` : `${(min / 60).toFixed(min < 600 ? 1 : 0)} hours`
}

export function formatDate(ms?: number): string | null {
  return ms ? new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : null
}

/** "Today", "Yesterday", "3 days ago", "2 weeks ago", or a date. */
export function relativeDay(ms?: number): string | null {
  if (!ms) return null
  const start = (d: Date): number => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((start(new Date()) - start(new Date(ms))) / 86_400_000)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 7) return `${days} days ago`
  if (days < 31) return `${Math.floor(days / 7)} week${days < 14 ? '' : 's'} ago`
  return formatDate(ms)
}

/** Stable colors for games without artwork. */
export function titleHue(title: string): number {
  let hash = 0
  for (const ch of title) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0
  return hash % 360
}
