// Game Library's own PS4 controller support (replaces DS4Windows): PadBridge in "--controllers" mode
// turns real PS4 controllers into Xbox controllers (see padbridge/Controllers.cs).
//
// It runs as its own process so it keeps working if Game Library is closed mid-game. It writes its
// state to controller-engine.json in the app's data folder every half second, and stops cleanly when
// controller-engine.stop appears there.

import { app } from 'electron'
import { execFile, spawn } from 'child_process'
import fs from 'fs'
import path from 'path'
import type { ConnectedController } from '../shared/types'

export interface EnginePad {
  slot: number
  /** The player number (1-4) Windows gave its Xbox controller; 0 until known */
  player?: number
  connection: 'usb' | 'bluetooth'
  /** 0-100, or -1 when the controller hasn't said yet */
  battery: number
  charging: boolean
}

export interface EngineStatus {
  pid: number
  updated: number
  error: string | null
  pads: EnginePad[]
}

/** The engine writes every 0.5 s; older than this means it's gone. */
const STALE_MS = 5000

export function padBridgePath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'padbridge', 'PadBridge.exe')
    : path.join(app.getAppPath(), 'build', 'padbridge', 'PadBridge.exe')
}

const statusPath = (): string => path.join(app.getPath('userData'), 'controller-engine.json')
const stopPath = (): string => path.join(app.getPath('userData'), 'controller-engine.stop')

export const engineAvailable = (): boolean => fs.existsSync(padBridgePath())

/** The engine's last report, or null if it isn't running. */
export function engineStatus(): EngineStatus | null {
  try {
    const s = JSON.parse(fs.readFileSync(statusPath(), 'utf8')) as EngineStatus
    return Date.now() - s.updated < STALE_MS ? s : null
  } catch {
    return null
  }
}

/** Running and working (an engine that couldn't reach the driver reports an error and exits). */
export function engineRunning(): boolean {
  const s = engineStatus()
  return !!s && !s.error
}

export function startEngine(): void {
  try {
    fs.rmSync(stopPath(), { force: true })
  } catch {
    // ignore
  }
  spawn(padBridgePath(), ['--controllers', app.getPath('userData')], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** Asks the engine to stop (it turns off rumble and unplugs its Xbox controllers), then makes sure. */
export async function stopEngine(): Promise<void> {
  const s = engineStatus()
  if (!s) return
  fs.writeFileSync(stopPath(), '')
  for (let i = 0; i < 16 && engineStatus(); i++) await sleep(250)
  if (!engineStatus()) return
  try {
    process.kill(s.pid) // didn't stop by itself: Windows unplugs its controllers when it exits
  } catch {
    // already gone
  }
  try {
    fs.rmSync(statusPath(), { force: true })
  } catch {
    // ignore
  }
}

/** Asks the engine to stop without waiting (for when Game Library is quitting). */
let listing: Promise<ConnectedController[]> | null = null
let listed: { at: number; list: ConnectedController[] } | null = null

/**
 * The real PS4 controllers connected now. While the engine runs it knows (with player numbers); otherwise
 * PadBridge --list has a quick look (about half a second). Cached briefly, and only one look at a time.
 */
export async function listControllers(): Promise<ConnectedController[]> {
  const status = engineStatus()
  if (status) {
    return status.pads.map((p) => ({ slot: p.slot, player: p.player || null, connection: p.connection, battery: p.battery, charging: p.charging }))
  }
  if (listed && Date.now() - listed.at < 2500) return listed.list
  if (!engineAvailable()) return []
  listing ??= new Promise<ConnectedController[]>((resolve) => {
    execFile(padBridgePath(), ['--list'], { windowsHide: true, timeout: 5000 }, (err, stdout) => {
      let list: ConnectedController[] = []
      try {
        const raw = JSON.parse(String(stdout).trim() || '[]') as { connection: 'usb' | 'bluetooth'; battery: number; charging: boolean }[]
        list = raw.map((c, i) => ({ slot: i + 1, player: null, connection: c.connection, battery: c.battery, charging: c.charging }))
      } catch {
        if (err && listed) list = listed.list // keep the last answer over a failed look
      }
      listed = { at: Date.now(), list }
      resolve(list)
    })
  }).finally(() => (listing = null))
  return listing
}

/** Asks the engine to re-plug its Xbox controllers, so they take the lowest free player numbers. */
export function requestEngineReplug(): void {
  if (!engineStatus()) return
  try {
    fs.writeFileSync(path.join(app.getPath('userData'), 'controller-engine.replug'), '')
  } catch {
    // ignore
  }
}

export function requestEngineStop(): void {
  if (!engineStatus()) return
  try {
    fs.writeFileSync(stopPath(), '')
  } catch {
    // ignore
  }
}

/** Waits for the engine's first report after starting it: its error, or null if it's working. */
export async function engineStartError(timeoutMs = 6000): Promise<string | null> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const s = engineStatus()
    if (s) return s.error
    await sleep(250)
  }
  return 'The controller helper (PadBridge) did not start.'
}
