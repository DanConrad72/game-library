// Epic's weekly free games, from the same public feed the Epic store's "Free Games" page uses (no sign-in).

import { app } from 'electron'
import type { FreeGame } from '../shared/types'
import { readCache, writeCache } from './store'

const CACHE = 'epic-free.json'
const MAX_AGE = 60 * 60_000

interface Offer {
  startDate: string
  endDate: string
  discountSetting?: { discountPercentage?: number }
}
interface Element {
  id: string
  title: string
  namespace: string
  productSlug?: string | null
  urlSlug?: string
  offerType?: string
  keyImages?: { type: string; url: string }[]
  catalogNs?: { mappings?: { pageSlug: string; pageType?: string }[] }
  offerMappings?: { pageSlug: string; pageType?: string }[]
  promotions?: {
    promotionalOffers?: { promotionalOffers: Offer[] }[]
    upcomingPromotionalOffers?: { promotionalOffers: Offer[] }[]
  } | null
}

const IMAGE_ORDER = ['OfferImageWide', 'DieselStoreFrontWide', 'Thumbnail', 'DieselGameBox', 'OfferImageTall']

function image(el: Element): string | null {
  for (const t of IMAGE_ORDER) {
    const hit = el.keyImages?.find((k) => k.type === t)
    if (hit) return /epicgames\.com/.test(hit.url) && !hit.url.includes('?') ? `${hit.url}?w=640&h=360&resize=1&quality=high` : hit.url
  }
  return null
}

function storeUrl(el: Element): string {
  const slug =
    el.catalogNs?.mappings?.find((m) => m.pageType === 'productHome')?.pageSlug ??
    el.offerMappings?.find((m) => m.pageType === 'productHome')?.pageSlug ??
    el.catalogNs?.mappings?.[0]?.pageSlug ??
    el.offerMappings?.[0]?.pageSlug ??
    el.productSlug?.replace(/\/home$/, '')
  return slug && slug !== '[]' ? `https://store.epicgames.com/p/${slug}` : 'https://store.epicgames.com/free-games'
}

/** The free 100%-off offer of a promotion list, if any. */
function freeOffer(groups?: { promotionalOffers: Offer[] }[]): Offer | undefined {
  return groups?.flatMap((g) => g.promotionalOffers).find((o) => o.discountSetting?.discountPercentage === 0)
}

export async function getFreeGames(): Promise<FreeGame[]> {
  const cached = readCache<{ at: number; games: FreeGame[] } | null>(CACHE, null)
  const now = Date.now()
  // Reuse the cache for an hour, unless one of its offers has ended since.
  if (cached && now - cached.at < MAX_AGE && cached.games.every((g) => g.upcoming || g.end > now)) return cached.games
  const country = app.getLocaleCountryCode() || 'US'
  const url = `https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=en-US&country=${country}&allowCountries=${country}`
  try {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Epic returned ${res.status}`)
    const data = (await res.json()) as { data?: { Catalog?: { searchStore?: { elements?: Element[] } } } }
    const games: FreeGame[] = []
    for (const el of data.data?.Catalog?.searchStore?.elements ?? []) {
      const current = freeOffer(el.promotions?.promotionalOffers)
      const upcoming = freeOffer(el.promotions?.upcomingPromotionalOffers)
      const offer = current ?? upcoming
      if (!offer) continue
      const start = Date.parse(offer.startDate)
      const end = Date.parse(offer.endDate)
      if (current && (now < start || now > end)) continue
      games.push({ id: el.id, title: el.title, namespace: el.namespace, image: image(el), url: storeUrl(el), start, end, upcoming: !current })
    }
    games.sort((a, b) => Number(a.upcoming) - Number(b.upcoming) || a.end - b.end)
    writeCache(CACHE, { at: now, games })
    return games
  } catch (e) {
    if (cached) return cached.games.filter((g) => g.upcoming || g.end > now)
    throw e
  }
}
