// Knows which games are running, records play sessions, and can bring a game to the front or close it.
//
// A long-lived PowerShell process lists running programs (with their file paths) every few seconds.
// A game is "running" while any program from its install folder is running — so this works for
// games started from Game Library, from Steam/Epic, or from a desktop shortcut.

import { spawn, execFile, type ChildProcess } from 'child_process'
import { shell } from 'electron'
import os from 'os'
import path from 'path'
import readline from 'readline'
import type { CloseResult, Game, RunningGame } from '../shared/types'
import { foreground } from './foreground'
import { updateGameState } from './store'

const POLL_SECONDS = 4
/** Sessions shorter than this (a launcher flashing up, a crash on start) aren't kept. */
const MIN_SESSION_MS = 60_000
const SAVE_EVERY_MS = 60_000
const MAX_SESSIONS = 500

interface Proc {
  Id: number
  Path: string
}

interface Live {
  since: number
  lastSeen: number
  savedAt: number
  pids: number[]
}

const norm = (p: string): string => path.resolve(p).toLowerCase().replace(/\\+$/, '')

/** Folders too broad to mean "this game" (a shortcut on the desktop must not claim every program there). */
function genericFolders(): Set<string> {
  const home = os.homedir()
  const list = [
    home,
    path.join(home, 'Desktop'),
    path.join(home, 'Downloads'),
    path.join(home, 'Documents'),
    path.join(home, 'OneDrive', 'Desktop'),
    process.env.ProgramFiles ?? 'C:\\Program Files',
    process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)',
    process.env.SystemRoot ?? 'C:\\Windows',
    path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
  ]
  return new Set(list.map(norm))
}

/** The folder whose programs count as this game, or null if it can't be tracked. */
export function processRoot(g: Game): string | null {
  if (!g.installed) return null
  let dir: string | undefined
  if (g.store === 'custom') {
    let exe = g.exePath ?? ''
    if (/\.lnk$/i.test(exe)) {
      try {
        exe = shell.readShortcutLink(exe).target
      } catch {
        return null
      }
    }
    if (!/\.exe$/i.test(exe)) return null // e.g. Microsoft Store shortcuts, batch files
    dir = path.dirname(exe)
  } else {
    dir = g.installPath
  }
  if (!dir) return null
  const root = norm(dir)
  if (genericFolders().has(root) || root.split('\\').filter(Boolean).length < 2) return null
  // Never track Game Library itself.
  if (norm(path.dirname(process.execPath)).startsWith(`${root}\\`) || norm(path.dirname(process.execPath)) === root) return null
  return root
}

export class SessionTracker {
  private live = new Map<string, Live>()
  private roots: { id: string; root: string }[] = []
  private rootsAt = 0
  private ps: ChildProcess | null = null
  private stopped = false
  /** File names (lower case) of everything running at the last look; null before the first look. */
  private programs: Set<string> | null = null

  constructor(
    private getGames: () => Game[],
    private onChange: (running: RunningGame[], sessionsChanged: boolean) => void
  ) {}

  start(): void {
    this.stopped = false
    const script = [
      "$ErrorActionPreference = 'SilentlyContinue'",
      'while ($true) {',
      '  $p = @(Get-Process | Where-Object { $_.Path } | Select-Object Id, Path)',
      '  [Console]::Out.WriteLine((ConvertTo-Json -Compress -InputObject $p))',
      '  [Console]::Out.Flush()',
      `  Start-Sleep -Seconds ${POLL_SECONDS}`,
      '}'
    ].join('\n')
    const ps = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true })
    this.ps = ps
    readline.createInterface({ input: ps.stdout }).on('line', (line) => {
      try {
        const parsed = JSON.parse(line) as Proc | Proc[]
        this.onSnapshot(Array.isArray(parsed) ? parsed : [parsed])
      } catch {
        /* partial line */
      }
    })
    ps.on('exit', () => {
      if (this.ps === ps) this.ps = null
      if (!this.stopped) setTimeout(() => this.start(), 10_000) // keep watching if PowerShell ever dies
    })
  }

  stop(): void {
    this.stopped = true
    this.ps?.kill()
    // Close any open sessions with what we last saw.
    for (const [id, l] of this.live) this.finish(id, l)
    this.live.clear()
  }

  /** Call when the library changes (games installed, added or removed). */
  invalidate(): void {
    this.rootsAt = 0
  }

  /** Has had its first look at what's running (a few seconds after start). */
  get ready(): boolean {
    return this.programs !== null
  }

  /** Whether a program (by file name, e.g. "EpicGamesLauncher.exe") was running at the last look, a few seconds ago at most. */
  isProgramRunning(fileName: string): boolean {
    return !!this.programs?.has(fileName.toLowerCase())
  }

  running(): RunningGame[] {
    return [...this.live.entries()].map(([id, l]) => ({ id, since: l.since }))
  }

  private refreshRoots(): void {
    if (Date.now() - this.rootsAt < 60_000) return
    this.rootsAt = Date.now()
    this.roots = []
    for (const g of this.getGames()) {
      const root = processRoot(g)
      if (root) this.roots.push({ id: g.id, root })
    }
  }

  private onSnapshot(procs: Proc[]): void {
    this.refreshRoots()
    this.programs = new Set(procs.map((p) => path.basename(p.Path).toLowerCase()))
    const now = Date.now()
    const found = new Map<string, number[]>()
    for (const p of procs) {
      const file = p.Path.toLowerCase()
      for (const r of this.roots) {
        if (file.startsWith(`${r.root}\\`)) {
          const list = found.get(r.id) ?? []
          list.push(p.Id)
          found.set(r.id, list)
        }
      }
    }
    let changed = false
    let sessionsChanged = false
    for (const [id, pids] of found) {
      const l = this.live.get(id)
      if (l) {
        l.lastSeen = now
        l.pids = pids
        if (now - l.savedAt >= SAVE_EVERY_MS) {
          this.save(id, l.since, now)
          l.savedAt = now
          sessionsChanged = true
        }
      } else {
        this.live.set(id, { since: now, lastSeen: now, savedAt: now, pids })
        this.save(id, now, now)
        changed = true
        sessionsChanged = true
      }
    }
    for (const [id, l] of this.live) {
      // Allow one missed poll (a game restarting itself, a launcher handing over).
      if (!found.has(id) && now - l.lastSeen > POLL_SECONDS * 2500) {
        this.finish(id, l)
        this.live.delete(id)
        changed = true
        sessionsChanged = true
      }
    }
    if (changed || sessionsChanged) this.onChange(this.running(), sessionsChanged)
  }

  /** Writes (or updates) the session that began at `since`. */
  private save(id: string, since: number, end: number): void {
    updateGameState(id, (s) => {
      const list = s.sessions ?? []
      const existing = list.find((x) => x[0] === since)
      if (existing) existing[1] = end
      else list.push([since, end])
      s.sessions = list.slice(-MAX_SESSIONS)
      s.lastPlayed = Math.max(s.lastPlayed ?? 0, end)
    })
  }

  private finish(id: string, l: Live): void {
    if (l.lastSeen - l.since < MIN_SESSION_MS) {
      updateGameState(id, (s) => {
        s.sessions = (s.sessions ?? []).filter((x) => x[0] !== l.since)
      })
    } else this.save(id, l.since, l.lastSeen)
  }

  /** Process ids of a running game's programs (empty if it isn't running). */
  pidsOf(id: string): number[] {
    return this.live.get(id)?.pids ?? []
  }

  /** Brings the game's window to the front. */
  async focus(id: string): Promise<{ ok: boolean; message?: string }> {
    const pids = this.pidsOf(id)
    if (!pids.length) return { ok: false, message: 'The game isn’t running.' }
    return (await foreground.process(pids)) ? { ok: true } : { ok: false, message: 'Couldn’t find the game’s window.' }
  }

  /** Asks the game to close; with `force`, ends it immediately. */
  async close(id: string, force: boolean): Promise<CloseResult> {
    const pids = this.pidsOf(id)
    if (!pids.length) return { ok: true, message: 'The game isn’t running.' }
    const args = [...(force ? ['/F'] : []), '/T', ...pids.flatMap((p) => ['/PID', String(p)])]
    await run('taskkill', args)
    // Give it a few seconds to save and exit.
    for (let i = 0; i < (force ? 6 : 12); i++) {
      if (!pids.some(alive)) return { ok: true, message: 'Game closed.' }
      await new Promise((r) => setTimeout(r, 500))
    }
    return force
      ? { ok: false, message: 'Windows wouldn’t close the game (it may be running as administrator).' }
      : { ok: false, needsForce: true, message: 'The game didn’t close when asked. It may be showing a save prompt.' }
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function run(file: string, args: string[]): Promise<string> {
  return new Promise((resolve) =>
    execFile(file, args, { windowsHide: true, timeout: 20_000 }, (_err, stdout) => resolve(String(stdout ?? '')))
  )
}
