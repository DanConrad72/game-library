export type Store = 'steam' | 'epic' | 'custom'

export interface EpicIds {
  namespace: string
  catalogItemId: string
  appName: string
}

export interface Game {
  /** "steam:<appid>" | "epic:<appName>" | "custom:<uuid>" */
  id: string
  store: Store
  title: string
  installed: boolean
  installPath?: string
  /** Full path of the executable (custom games, installed Epic games) */
  exePath?: string
  sizeBytes?: number
  /** Image URLs to try in order */
  covers: string[]
  /** Wide background art (16:9-ish), best first */
  heroes?: string[]
  /** Minutes Game Library has seen this game running (all time / last 7 days) */
  trackedMinutes?: number
  weekMinutes?: number
  steamAppId?: number
  epic?: EpicIds
  playtimeMinutes?: number
  lastPlayed?: number
  favorite: boolean
  /** Start DS4Windows while this game runs (Epic games only) */
  ds4Windows: boolean
  /** Game was added to Steam by the older Steam-based controller fix */
  steamShortcut: boolean
}

export interface LibraryData {
  games: Game[]
  lastSync: number | null
  warnings: string[]
  /** Play time over the last 7 days (from sessions Game Library tracked) */
  week?: WeekStats
}

export interface WeekStats {
  minutes: number
  sessions: number
  /** Minutes per day, oldest first; the last entry is today */
  days: number[]
  topGameId: string | null
}

/** A game that's running right now. */
export interface RunningGame {
  id: string
  since: number
}

/** A game Epic is giving away (now, or soon). */
export interface FreeGame {
  id: string
  title: string
  namespace: string
  image: string | null
  url: string
  start: number
  end: number
  upcoming: boolean
}

/** What phones show up as: a PS4 controller (DualShock 4) or an Xbox controller (XInput). */
export type PhonePadKind = 'ds4' | 'x360'
/** The setting: auto = Xbox while DS4Windows runs (to match a real PS4 controller), else PS4. */
export type PhonePadType = 'auto' | PhonePadKind

/** A phone acting as a controller (one of 4 player slots). */
export interface PhoneSlot {
  slot: number
  /** The private link for this player (also shown as a QR code). */
  url: string
  /** QR code image (data URL). */
  qr: string
  connected: boolean
  device: string | null
  since: number | null
  /** Kind of virtual controller plugged in for this phone. */
  kind: PhonePadKind | null
  /** Player number the game gave it (known for Xbox controllers). */
  gamePlayer: number | null
}

export interface PhonePadsView {
  enabled: boolean
  running: boolean
  /** This PC's address on the home network. */
  address: string | null
  port: number
  slots: PhoneSlot[]
  error: string | null
  /** Whether Windows Firewall lets phones connect (null = unknown). */
  firewallAllowed: boolean | null
  padType: PhonePadType
  /** What phones are right now (padType resolved). */
  kind: PhonePadKind
  ds4WindowsRunning: boolean
}

export interface CloseResult extends ActionResult {
  /** The game didn't close when asked; it can be forced (unsaved progress may be lost). */
  needsForce?: boolean
}

export interface SteamAccount {
  steamId64: string
  accountId: string
  personaName: string
  mostRecent: boolean
}

export interface SettingsView {
  steamAccountId64: string | null
  hasSteamApiKey: boolean
  epicSignedIn: boolean
  epicDisplayName: string | null
  steamFound: boolean
  epicFound: boolean
  ds4Path: string | null
  ds4ForEpic: boolean
  /** What turns a PS4 controller into an Xbox one: Game Library itself, or DS4Windows */
  controllerEngine: ControllerEngine
  /** Game Library's own controller support is installed */
  builtInAvailable: boolean
  fullscreenOnOpen: boolean
  minimizeOnPlay: boolean
  returnOnExit: boolean
  minimizeStoreLaunchers: boolean
  warmEpic: boolean
  /** PS4 light bar colour per controller number (#rrggbb) */
  lightColors: string[]
  lightBrightness: LightBrightness
}

export type ControllerEngine = 'builtin' | 'ds4windows'

export type LightBrightness = 'off' | 'low' | 'medium' | 'high'

/** A real PS4 controller that's connected (phone controllers aren't included). */
export interface ConnectedController {
  /** Controller number (light colour); in connection order */
  slot: number
  /** Player number in games, when known (while Game Library's controller support is on) */
  player: number | null
  connection: 'usb' | 'bluetooth'
  /** 0-100, or -1 when unknown */
  battery: number
  charging: boolean
}

/** Which controller numbers Game Library's controller engine has connected right now. */
export interface ControllerSlots {
  /** The engine is running (otherwise `slots` is empty and nothing is known) */
  running: boolean
  slots: number[]
}

/** A light bar change: one controller's colour, and/or the brightness. */
export interface LightChange {
  slot?: number
  color?: string
  brightness?: LightBrightness
}

/** The on/off settings (Screen and When you play). */
export type ToggleSetting = 'fullscreenOnOpen' | 'minimizeOnPlay' | 'returnOnExit' | 'minimizeStoreLaunchers' | 'warmEpic'

/** How a game start is going (text null: it's done, or Game Library stopped following it). */
export interface LaunchStatus {
  id: string
  text: string | null
}

export interface ControllerFixResult {
  ok: boolean
  /** Steam is running and must be restarted to apply the change */
  needsSteamRestart?: boolean
  message: string
}

export interface ActionResult {
  ok: boolean
  message?: string
}

export interface Api {
  getLibrary(): Promise<LibraryData>
  refreshLibrary(): Promise<LibraryData>
  launch(id: string): Promise<ActionResult>
  install(id: string): Promise<ActionResult>
  openFolder(id: string): Promise<ActionResult>
  toggleFavorite(id: string): Promise<LibraryData>
  addCustomGame(): Promise<LibraryData>
  removeCustomGame(id: string): Promise<LibraryData>
  /** Removes the older Steam shortcut (enabled=false). */
  setControllerFix(id: string, enabled: boolean, restartSteam: boolean): Promise<ControllerFixResult>
  setGameDs4(id: string, enabled: boolean): Promise<LibraryData>
  setDs4ForEpic(enabled: boolean): Promise<SettingsView>
  browseDs4Path(): Promise<SettingsView>
  isDs4Running(): Promise<boolean>
  closeDs4(): Promise<ActionResult>
  getSettings(): Promise<SettingsView>
  getSteamAccounts(): Promise<SteamAccount[]>
  setSteamAccount(steamId64: string): Promise<SettingsView>
  setSteamApiKey(key: string): Promise<SettingsView>
  epicSignIn(): Promise<ActionResult>
  epicSignOut(): Promise<SettingsView>
  openExternal(url: string): Promise<void>
  getRunning(): Promise<RunningGame[]>
  onRunningChanged(cb: (running: RunningGame[]) => void): () => void
  /** Fires when play sessions change the library (so it can be reloaded). */
  onLibraryChanged(cb: () => void): () => void
  focusGame(id: string): Promise<ActionResult>
  closeGame(id: string, force: boolean): Promise<CloseResult>
  getFreeGames(): Promise<FreeGame[]>
  getPhonePads(): Promise<PhonePadsView>
  setPhonePadsEnabled(on: boolean): Promise<PhonePadsView>
  resetPhoneLink(slot: number): Promise<PhonePadsView>
  disconnectPhone(slot: number): Promise<PhonePadsView>
  allowPhoneFirewall(): Promise<PhonePadsView>
  setPhonePadType(type: PhonePadType): Promise<PhonePadsView>
  setToggleSetting(key: ToggleSetting, on: boolean): Promise<SettingsView>
  setControllerEngine(engine: ControllerEngine): Promise<SettingsView>
  /** The Controllers page's test: also turns on PS4 → Xbox support so you can see what Epic games get */
  controllerTest(on: boolean): Promise<ActionResult>
  /** Saves a light bar change and shows it on the controller straight away. */
  setLights(change: LightChange): Promise<SettingsView>
  /** The controller numbers in use (known while the controller engine runs). */
  controllerSlots(): Promise<ControllerSlots>
  /** The real PS4 controllers connected now, with connection and battery. */
  listControllers(): Promise<ConnectedController[]>
  /** Fires when Game Library comes back after a game closes (to show the home screen). */
  onReturnHome(cb: () => void): () => void
  /** Messages from Game Library itself (e.g. how a game start is going) */
  onNotice(cb: (text: string, kind: 'ok' | 'error') => void): () => void
  /** How a game started with Play is getting on, until its window is up */
  onLaunchStatus(cb: (status: LaunchStatus) => void): () => void
  onPhonePadsChanged(cb: (view: PhonePadsView) => void): () => void
}
