// DS4Windows integration: run DS4Windows only while an Epic game is running.
//
// DS4Windows makes a PS4/PS5 controller appear as an Xbox controller, which is
// what most PC games expect. Running it only during Epic games keeps it from
// interfering with Steam games (Steam handles controllers itself).

import { dialog, shell } from 'electron'
import { execFile, spawn } from 'child_process'
import fs from 'fs'
import path from 'path'
import { promisify } from 'util'
import { anyRunning, listExeNames, sleep } from './controllerFix'
import { epicUri, findEpicManifest } from './epic'
import { getSettings, saveSettings, updateGameState } from './store'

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

async function startDs4(exe: string): Promise<void> {
  spawn(exe, ['-m'], { cwd: path.dirname(exe), detached: true, stdio: 'ignore' }).unref()
  if (!(await waitUntil(isDs4Running, 20_000))) throw new Error('DS4Windows did not start.')
  await sleep(3000) // give it time to connect the controller and create the virtual Xbox pad
}

export async function stopDs4(exe: string): Promise<void> {
  // Ask DS4Windows to shut down cleanly; fall back to closing it.
  spawn(exe, ['-command', 'shutdown'], { cwd: path.dirname(exe), detached: true, stdio: 'ignore' }).unref()
  if (await waitUntil(async () => !(await isDs4Running()), 10_000)) return
  await execFileAsync('taskkill', ['/IM', EXE], { windowsHide: true }).catch(() => undefined)
  if (await waitUntil(async () => !(await isDs4Running()), 5000)) return
  await execFileAsync('taskkill', ['/F', '/IM', EXE], { windowsHide: true }).catch(() => undefined)
}

/**
 * Runs in a separate background process (started with "--ds4-session epic:<appName>"),
 * so it keeps working even if the Game Library window is closed.
 */
export async function runDs4Session(target: string): Promise<void> {
  const appName = target.replace(/^epic:/, '')
  const m = findEpicManifest(appName)
  if (!m) throw new Error('This Epic game is no longer installed.')
  const uri = epicUri({ namespace: m.CatalogNamespace, catalogItemId: m.CatalogItemId, appName }, 'launch')

  const exe = await findDs4Path()
  if (!exe) {
    await dialog.showMessageBox({
      type: 'warning',
      title: 'Game Library',
      message: 'DS4Windows was not found',
      detail: 'The game will start without it. Set the DS4Windows location in Game Library > Settings.'
    })
    await shell.openExternal(uri)
    return
  }

  const startedByUs = !(await isDs4Running())
  if (startedByUs) await startDs4(exe)

  try {
    updateGameState(`epic:${appName}`, (g) => {
      g.lastPlayed = Date.now()
    })
    await shell.openExternal(uri)

    // Wait for the game to appear (Epic may need to start or update first), then until it exits.
    const exeNames = listExeNames(m.InstallLocation)
    const appearDeadline = Date.now() + 10 * 60_000
    let seen = false
    while (!seen && Date.now() < appearDeadline) {
      await sleep(3000)
      seen = await anyRunning(exeNames)
    }
    let idleChecks = 0
    while (seen && idleChecks < 3) {
      await sleep(5000)
      idleChecks = (await anyRunning(exeNames)) ? 0 : idleChecks + 1
    }
  } finally {
    // Only close DS4Windows if this session opened it.
    if (startedByUs) await stopDs4(exe)
  }
}
