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

/** Finds DS4Windows.exe (saved location, running copy, then common folders) and remembers it. */
export async function findDs4Path(): Promise<string | null> {
  const settings = getSettings()
  if (settings.ds4Path && fs.existsSync(settings.ds4Path)) return settings.ds4Path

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
  return found
}

export function setDs4Path(p: string | null): void {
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

/** The games DS4Windows was turned on for (kept on disk, so it's closed even after a restart). */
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
  const exe = await findDs4Path()
  if (exe && (await isDs4Running())) await stopDs4(exe)
}
