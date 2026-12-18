// DS4Windows integration: run DS4Windows only while an Epic game is running (see ds4Session.ts).
//
// DS4Windows makes a PS4/PS5 controller appear as an Xbox controller, which is
// what most PC games expect. Running it only during Epic games keeps it from
// interfering with Steam games (Steam handles controllers itself).

import { execFile, spawn } from 'child_process'
import fs from 'fs'
import path from 'path'
import { promisify } from 'util'
import { anyRunning, listExeNames, sleep } from './controllerFix'
import { findEpicManifest } from './epic'
import { engineAvailable, engineRunning, startEngine, stopEngine } from './padEngine'
import { getSettings, getUserState, saveSettings, saveUserState } from './store'

const execFileAsync = promisify(execFile)
const EXE = 'DS4Windows.exe'

export async function isDs4Running(): Promise<boolean> {
  return anyRunning(new Set([EXE.toLowerCase()]))
}

async function runningDs4Path(): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(
      'powershell',
      ['-NoProfile', '-Command', '(Get-Process DS4Windows -ErrorAction SilentlyContinue | Select-Object -First 1).Path'],
      { windowsHide: true }
    )
    const p = stdout.trim()
    return p && fs.existsSync(p) ? p : null
  } catch {
    return null
  }
}

function searchFor(root: string, depth: number): string | null {
  let entries: fs.Dirent[] = []
  try {
    entries = fs.readdirSync(root, { withFileTypes: true })
  } catch {
    return null
  }
  for (const e of entries) if (e.isFile() && e.name.toLowerCase() === EXE.toLowerCase()) return path.join(root, e.name)
  if (depth <= 0) return null
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules' || e.name === 'WindowsApps') continue
    const hit = searchFor(path.join(root, e.name), depth - 1)
    if (hit) return hit
  }
  return null
}

/** The saved DS4Windows.exe location, if it's still there. Instant (no searching). */
export function savedDs4Path(): string | null {
  const p = getSettings().ds4Path
  return p && fs.existsSync(p) ? p : null
}

/** When the last search came up empty: searching the PC takes ~1 s, so it isn't repeated within a minute. */
let lastFailedSearch = 0

/** Finds DS4Windows.exe (saved location, running copy, then common folders) and remembers it. */
export async function findDs4Path(): Promise<string | null> {
  const saved = savedDs4Path()
  if (saved) return saved
  if (Date.now() - lastFailedSearch < 60_000) return null

  let found = await runningDs4Path()
  if (!found) {
    const home = process.env.USERPROFILE ?? ''
    const roots = [
      path.join(home, 'Downloads'),
      path.join(home, 'Desktop'),
      path.join(home, 'OneDrive', 'Desktop'),
      path.join(home, 'Documents'),
      process.env.ProgramFiles,
      process.env['ProgramFiles(x86)'],
      process.env.LOCALAPPDATA,
      process.env.APPDATA,
      'C:\\DS4Windows'
    ].filter((r): r is string => !!r)
    for (const r of roots) {
      found = searchFor(r, 3)
      if (found) break
    }
  }
  if (found) saveSettings({ ...getSettings(), ds4Path: found })
  else lastFailedSearch = Date.now()
  return found
}

export function setDs4Path(p: string | null): void {
  lastFailedSearch = 0
  saveSettings({ ...getSettings(), ds4Path: p })
}

async function waitUntil(check: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await check()) return true
    await sleep(500)
  }
  return false
}

/** Starts DS4Windows minimized to the tray. Doesn't wait: it gets ready while the game loads. */
export function startDs4(exe: string): void {
  spawn(exe, ['-m'], { cwd: path.dirname(exe), detached: true, stdio: 'ignore' }).unref()
}

export async function stopDs4(exe: string): Promise<void> {
  // Ask DS4Windows to shut down cleanly; fall back to closing it.
  spawn(exe, ['-command', 'shutdown'], { cwd: path.dirname(exe), detached: true, stdio: 'ignore' }).unref()
  if (await waitUntil(async () => !(await isDs4Running()), 10_000)) return
  await execFileAsync('taskkill', ['/IM', EXE], { windowsHide: true }).catch(() => undefined)
  if (await waitUntil(async () => !(await isDs4Running()), 5000)) return
  await execFileAsync('taskkill', ['/F', '/IM', EXE], { windowsHide: true }).catch(() => undefined)
}

// ---------------- PS4 controller support: Game Library's own, or DS4Windows ----------------

export const usingBuiltIn = (): boolean => getSettings().controllerEngine !== 'ds4windows'

/** Can PS4 controller support be turned on (the chosen engine is installed)? */
export async function controllerSupportAvailable(): Promise<boolean> {
  return usingBuiltIn() ? engineAvailable() : !!(await findDs4Path())
}

/** Is a PS4 controller already being turned into an Xbox one (by Game Library or DS4Windows)? */
export async function controllerSupportOn(): Promise<boolean> {
  if (engineRunning()) return true
  // Looking for DS4Windows takes ~0.3 s: only worth it when it's the chosen engine or still installed.
  return (!usingBuiltIn() || !!savedDs4Path()) && (await isDs4Running())
}

export async function startControllerSupport(): Promise<void> {
  if (usingBuiltIn()) return startEngine()
  const exe = await findDs4Path()
  if (exe) startDs4(exe)
}

/** Turns off what Game Library turned on. (A DS4Windows you opened yourself is only closed in DS4Windows mode.) */
export async function stopControllerSupport(): Promise<void> {
  await stopEngine()
  if (usingBuiltIn()) return
  const exe = await findDs4Path()
  if (exe && (await isDs4Running())) await stopDs4(exe)
}

/** The games PS4 controller support was turned on for (kept on disk, so it's closed even after a restart). */
export const getDs4Games = (): string[] => getUserState().ds4Games ?? []
export function saveDs4Games(ids: string[]): void {
  const s = getUserState()
  s.ds4Games = ids
  saveUserState(s)
}

/**
 * Background helper (started as "--ds4-watch epic:<app>,epic:<app>") for when Game Library is closed
 * while a game that needs DS4Windows is still loading or running: waits until those games have ended,
 * then closes DS4Windows. Gives up waiting for a game that never starts after 10 minutes.
 */
export async function runDs4Watch(target: string): Promise<void> {
  const exeNames = new Set<string>()
  for (const id of target.split(',')) {
    const m = findEpicManifest(id.replace(/^epic:/, ''))
    if (m) for (const n of listExeNames(m.InstallLocation)) exeNames.add(n)
  }
  const appearDeadline = Date.now() + 10 * 60_000
  let seen = false
  let idleChecks = 0
  while (exeNames.size) {
    await sleep(5000)
    if (await anyRunning(exeNames)) {
      seen = true
      idleChecks = 0
    } else if (seen ? ++idleChecks >= 3 : Date.now() > appearDeadline) {
      break
    }
  }
  // Only if Game Library hasn't been reopened and taken over in the meantime.
  if (getDs4Games().join(',') !== target) return
  saveDs4Games([])
  await stopControllerSupport()
}
