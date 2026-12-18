// Epic Games: installed games (local manifests), sign-in, owned library and launch auth.
//
// Sign-in uses the same public Epic Games Launcher client that the open-source
// launchers Legendary and Heroic use: the user logs in on Epic's own page and we
// receive an authorization code, which is exchanged for tokens on the user's machine.

import { BrowserWindow } from 'electron'
import { execFile } from 'child_process'
import fs from 'fs'
import path from 'path'
import type { Game } from '../shared/types'
import { getSecrets, readCache, saveSecrets, writeCache, type EpicTokens } from './store'

const CLIENT_ID = '34a02cf8f4414e29b15921876da36f9a'
const CLIENT_SECRET = 'daafbccc737745039dffe53d94fc76cf'
const BASIC_AUTH = 'basic ' + Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')
const OAUTH_HOST = 'https://account-public-service-prod03.ol.epicgames.com'
const LIBRARY_HOST = 'https://library-service.live.use1a.on.epicgames.com'
const CATALOG_HOST = 'https://catalog-public-service-prod06.ol.epicgames.com'
const LOGIN_URL =
  'https://www.epicgames.com/id/login?redirectUrl=' +
  encodeURIComponent(`https://www.epicgames.com/id/api/redirect?clientId=${CLIENT_ID}&responseType=code`)

// ---------- installed games ----------

export interface EpicManifest {
  DisplayName: string
  AppName: string
  CatalogNamespace: string
  CatalogItemId: string
  InstallLocation: string
  LaunchExecutable: string
  LaunchCommand?: string
  InstallSize?: number
  MainGameAppName?: string
  bIsIncompleteInstall?: boolean
}

export function epicManifestDir(): string {
  return path.join(process.env.PROGRAMDATA ?? 'C:\\ProgramData', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests')
}

export function epicInstalled(): boolean {
  return fs.existsSync(epicManifestDir())
}

export function readEpicManifests(): EpicManifest[] {
  const dir = epicManifestDir()
  let files: string[] = []
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.item'))
  } catch {
    return []
  }
  const out: EpicManifest[] = []
  for (const f of files) {
    try {
      const m = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as EpicManifest
      if (!m.AppName || m.bIsIncompleteInstall) continue
      if (m.MainGameAppName && m.MainGameAppName !== m.AppName) continue // DLC
      if (m.AppName.startsWith('UE_')) continue // Unreal Engine install
      out.push(m)
    } catch {
      /* skip unreadable manifest */
    }
  }
  return out
}

export function findEpicManifest(appName: string): EpicManifest | undefined {
  return readEpicManifests().find((m) => m.AppName === appName)
}

export function scanEpicInstalled(): Game[] {
  return readEpicManifests().map((m) => ({
    id: `epic:${m.AppName}`,
    store: 'epic' as const,
    title: m.DisplayName,
    installed: true,
    installPath: m.InstallLocation,
    exePath: m.LaunchExecutable ? path.join(m.InstallLocation, m.LaunchExecutable) : undefined,
    sizeBytes: m.InstallSize || undefined,
    covers: [],
    epic: { namespace: m.CatalogNamespace, catalogItemId: m.CatalogItemId, appName: m.AppName },
    favorite: false,
    ds4Windows: false,
    steamShortcut: false
  }))
}

// ---------- auth ----------

interface TokenResponse {
  access_token: string
  expires_at: string
  refresh_token?: string
  refresh_expires_at?: string
  account_id?: string
  displayName?: string
  errorMessage?: string
}

async function tokenRequest(body: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(`${OAUTH_HOST}/account/api/oauth/token`, {
    method: 'POST',
    headers: { Authorization: BASIC_AUTH, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString()
  })
  const data = (await res.json()) as TokenResponse
  if (!res.ok) throw new Error(data.errorMessage ?? `Epic sign-in failed (HTTP ${res.status}).`)
  return data
}

function storeTokens(t: TokenResponse): EpicTokens {
  const tokens: EpicTokens = {
    accessToken: t.access_token,
    accessExpires: Date.parse(t.expires_at),
    refreshToken: t.refresh_token ?? '',
    refreshExpires: t.refresh_expires_at ? Date.parse(t.refresh_expires_at) : 0,
    accountId: t.account_id ?? '',
    displayName: t.displayName ?? ''
  }
  const s = getSecrets()
  s.epic = tokens
  saveSecrets(s)
  return tokens
}

export function epicAccount(): { displayName: string } | null {
  const t = getSecrets().epic
  return t ? { displayName: t.displayName } : null
}

export function epicSignOut(): void {
  const s = getSecrets()
  delete s.epic
  saveSecrets(s)
}

/** Returns a valid user token, refreshing it if needed. Null when signed out. */
export async function getEpicUserToken(): Promise<EpicTokens | null> {
  const t = getSecrets().epic
  if (!t) return null
  if (t.accessExpires - Date.now() > 5 * 60_000) return t
  if (!t.refreshToken || t.refreshExpires < Date.now()) {
    epicSignOut()
    throw new Error('Your Epic sign-in expired. Sign in again in Settings.')
  }
  const r = await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refreshToken, token_type: 'eg1' })
  return storeTokens(r)
}

let appToken: { token: string; expires: number } | null = null
/** Token for public catalog lookups (cover art) when the user is not signed in. */
async function getCatalogToken(): Promise<string> {
  const user = await getEpicUserToken().catch(() => null)
  if (user) return user.accessToken
  if (appToken && appToken.expires - Date.now() > 60_000) return appToken.token
  const r = await tokenRequest({ grant_type: 'client_credentials', token_type: 'eg1' })
  appToken = { token: r.access_token, expires: Date.parse(r.expires_at) }
  return appToken.token
}

/** Opens Epic's sign-in page and waits for the authorization code. */
export function epicSignIn(parent: BrowserWindow | null): Promise<string> {
  return new Promise((resolve, reject) => {
    const win = new BrowserWindow({
      width: 520,
      height: 760,
      parent: parent ?? undefined,
      modal: !!parent,
      title: 'Sign in to Epic Games',
      autoHideMenuBar: true,
      webPreferences: { partition: 'epic-login', contextIsolation: true, nodeIntegration: false }
    })
    // Epic's page may refuse unknown browsers; present as plain Chrome.
    win.webContents.setUserAgent(win.webContents.getUserAgent().replace(/\s(Electron|game-library)\/\S+/gi, ''))
    let done = false

    const check = async (): Promise<void> => {
      if (done || win.isDestroyed()) return
      const url = win.webContents.getURL()
      if (!url.includes('/id/api/redirect')) return
      try {
        const text: string = await win.webContents.executeJavaScript('document.body.innerText')
        const data = JSON.parse(text) as { authorizationCode?: string | null }
        if (!data.authorizationCode) return // not signed in yet
        done = true
        const tokens = storeTokens(
          await tokenRequest({ grant_type: 'authorization_code', code: data.authorizationCode, token_type: 'eg1' })
        )
        win.close()
        resolve(tokens.displayName)
      } catch (e) {
        if (done) {
          if (!win.isDestroyed()) win.close()
          reject(e)
        }
      }
    }

    win.webContents.on('did-finish-load', check)
    win.webContents.on('did-navigate', check)
    win.on('closed', () => {
      if (!done) reject(new Error('Sign-in window was closed before finishing.'))
    })
    win.loadURL(LOGIN_URL)
  })
}

/** Command-line arguments that let an Epic game start without the Epic launcher. */
export async function epicLaunchArgs(m: EpicManifest): Promise<string[] | null> {
  const t = await getEpicUserToken()
  if (!t) return null
  const res = await fetch(`${OAUTH_HOST}/account/api/oauth/exchange`, {
    headers: { Authorization: `bearer ${t.accessToken}` }
  })
  if (!res.ok) throw new Error(`Could not get an Epic launch code (HTTP ${res.status}).`)
  const { code } = (await res.json()) as { code: string }
  return [
    '-AUTH_LOGIN=unused',
    `-AUTH_PASSWORD=${code}`,
    '-AUTH_TYPE=exchangecode',
    `-epicapp=${m.AppName}`,
    '-epicenv=Prod',
    '-EpicPortal',
    `-epicusername=${t.displayName}`,
    `-epicuserid=${t.accountId}`,
    '-epiclocale=en-US',
    `-epicsandboxid=${m.CatalogNamespace}`
  ]
}

// ---------- owned library + catalog ----------

interface LibraryRecord {
  namespace: string
  catalogItemId: string
  appName: string
  sandboxType?: string
}

interface CatalogItem {
  title: string
  keyImages?: { type: string; url: string }[]
  categories?: { path: string }[]
  mainGameItem?: unknown
}

export type CatalogCache = Record<string, CatalogItem | null>
const CATALOG_CACHE = 'epic-catalog.json'
const IMAGE_ORDER = ['DieselGameBoxTall', 'OfferImageTall', 'DieselStoreFrontTall', 'DieselGameBox', 'OfferImageWide', 'Thumbnail']

export function epicCovers(item: CatalogItem | null | undefined): string[] {
  if (!item?.keyImages) return []
  // Epic's CDN can resize on the fly; full-size art is 1–3 MB per image.
  const sized = (url: string): string =>
    /epicgames\.com/.test(url) && !url.includes('?') ? `${url}?h=900&w=600&resize=1&quality=high` : url
  return IMAGE_ORDER.flatMap((t) => item.keyImages!.filter((k) => k.type === t).map((k) => sized(k.url)))
}

async function fetchCatalogItem(token: string, ns: string, id: string): Promise<CatalogItem | null> {
  const url =
    `${CATALOG_HOST}/catalog/api/shared/namespace/${encodeURIComponent(ns)}/bulk/items` +
    `?id=${encodeURIComponent(id)}&includeDLCDetails=true&includeMainGameDetails=true&country=US&locale=en-US`
  const res = await fetch(url, { headers: { Authorization: `bearer ${token}` } })
  if (!res.ok) return null
  const data = (await res.json()) as Record<string, CatalogItem>
  return data[id] ?? null
}

/** Looks up titles and cover art, cached on disk. Runs a few requests at a time. */
export async function getCatalogItems(ids: { namespace: string; catalogItemId: string }[]): Promise<CatalogCache> {
  const cache = readCache<CatalogCache>(CATALOG_CACHE, {})
  const missing = ids.filter((i) => !(`${i.namespace}:${i.catalogItemId}` in cache))
  if (missing.length) {
    const token = await getCatalogToken()
    let next = 0
    const worker = async (): Promise<void> => {
      while (next < missing.length) {
        const i = missing[next++]
        cache[`${i.namespace}:${i.catalogItemId}`] = await fetchCatalogItem(token, i.namespace, i.catalogItemId).catch(
          () => null
        )
      }
    }
    await Promise.all(Array.from({ length: 6 }, worker))
    writeCache(CATALOG_CACHE, cache)
  }
  return cache
}

export async function fetchEpicOwned(): Promise<Game[]> {
  const t = await getEpicUserToken()
  if (!t) return []
  const records: LibraryRecord[] = []
  let cursor: string | undefined
  do {
    const url = `${LIBRARY_HOST}/library/api/public/items?includeMetadata=true${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
    const res = await fetch(url, { headers: { Authorization: `bearer ${t.accessToken}` } })
    if (!res.ok) throw new Error(`Epic library request failed (HTTP ${res.status}).`)
    const data = (await res.json()) as { records: LibraryRecord[]; responseMetadata?: { nextCursor?: string } }
    records.push(...data.records)
    cursor = data.responseMetadata?.nextCursor
  } while (cursor)

  const relevant = records.filter((r) => r.appName && r.namespace !== 'ue' && r.sandboxType !== 'PRIVATE')
  const catalog = await getCatalogItems(relevant)
  const seen = new Set<string>()
  const games: Game[] = []
  for (const r of relevant) {
    if (seen.has(r.appName)) continue
    const item = catalog[`${r.namespace}:${r.catalogItemId}`]
    if (!item) continue
    if (item.mainGameItem) continue // DLC
    const cats = (item.categories ?? []).map((c) => c.path)
    if (cats.some((c) => c === 'addons' || c.startsWith('addons/') || c === 'digitalextras' || c === 'plugins')) continue
    seen.add(r.appName)
    games.push({
      id: `epic:${r.appName}`,
      store: 'epic',
      title: item.title,
      installed: false,
      covers: epicCovers(item),
      heroes: epicHeroes(item),
      epic: { namespace: r.namespace, catalogItemId: r.catalogItemId, appName: r.appName },
      favorite: false,
      ds4Windows: false,
      steamShortcut: false
    })
  }
  return games
}

/** The Epic Games launcher program (from its link handler in the registry, else its usual place). */
export async function epicLauncherPath(): Promise<string | null> {
  const handler = await new Promise<string>((resolve) =>
    execFile('reg', ['query', 'HKCR\\com.epicgames.launcher\\shell\\open\\command', '/ve'], { windowsHide: true }, (_e, out) =>
      resolve(String(out ?? ''))
    )
  )
  const programFiles = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'
  const usual = path.join(programFiles, 'Epic Games', 'Launcher', 'Portal', 'Binaries', 'Win64', 'EpicGamesLauncher.exe')
  const candidates = [/"([^"]+EpicGamesLauncher\.exe)"/i.exec(handler)?.[1], usual]
  return candidates.find((p): p is string => !!p && fs.existsSync(p)) ?? null
}

export function epicUri(g: { namespace: string; catalogItemId: string; appName: string }, action: 'launch' | 'install'): string {
  const id = `${g.namespace}%3A${g.catalogItemId}%3A${g.appName}`
  return `com.epicgames.launcher://apps/${id}?action=${action}${action === 'launch' ? '&silent=true' : ''}`
}

const HERO_ORDER = ['DieselStoreFrontWide', 'OfferImageWide', 'DieselGameBox', 'Thumbnail']

/** Wide background art for the home screen. */
export function epicHeroes(item: CatalogItem | null | undefined): string[] {
  if (!item?.keyImages) return []
  const sized = (url: string): string =>
    /epicgames\.com/.test(url) && !url.includes('?') ? `${url}?h=1080&w=1920&resize=1&quality=high` : url
  return HERO_ORDER.flatMap((t) => item.keyImages!.filter((k) => k.type === t).map((k) => sized(k.url)))
}
