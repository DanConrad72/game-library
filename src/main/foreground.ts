// Brings a window to the front on Windows.
//
// Windows blocks background apps from taking focus ("focus stealing" protection). The well-known way
// around it for a user-requested switch is a synthetic Alt key tap right before SetForegroundWindow.
// A PowerShell helper is kept running with the Win32 calls compiled, so switching is instant.

import { spawn, type ChildProcess } from 'child_process'
import readline from 'readline'

const SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -Name Win -Namespace GL -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr h);
[DllImport("user32.dll")] public static extern bool ShowWindowAsync(System.IntPtr h, int n);
[DllImport("user32.dll")] public static extern bool IsIconic(System.IntPtr h);
[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, System.UIntPtr extra);
[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, System.IntPtr pid);
[DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
[DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
[DllImport("user32.dll")] public static extern bool BringWindowToTop(System.IntPtr h);
'@
function Front([System.IntPtr]$h) {
  if ([GL.Win]::IsIconic($h)) { [void][GL.Win]::ShowWindowAsync($h, 9) }
  # Joining the foreground window's input queue lets us hand focus over; the Alt tap unlocks it.
  $me = [GL.Win]::GetCurrentThreadId()
  $them = [GL.Win]::GetWindowThreadProcessId([GL.Win]::GetForegroundWindow(), [System.IntPtr]::Zero)
  $joined = $them -ne 0 -and $them -ne $me -and [GL.Win]::AttachThreadInput($me, $them, $true)
  [GL.Win]::keybd_event(0x12, 0, 0, [System.UIntPtr]::Zero)
  [GL.Win]::keybd_event(0x12, 0, 2, [System.UIntPtr]::Zero)
  [void][GL.Win]::BringWindowToTop($h)
  $ok = [GL.Win]::SetForegroundWindow($h)
  if ($joined) { [void][GL.Win]::AttachThreadInput($me, $them, $false) }
  return ($ok -and [GL.Win]::GetForegroundWindow() -eq $h)
}
[Console]::Out.WriteLine('ready')
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $result = 'none'
  if ($line.StartsWith('hwnd:')) {
    if (Front ([System.IntPtr][long]$line.Substring(5))) { $result = 'ok' }
  } elseif ($line.StartsWith('minimize:')) {
    # Minimize these programs' windows without taking focus (SW_SHOWMINNOACTIVE), e.g. store launchers.
    $names = $line.Substring(9).Split(',')
    foreach ($p in Get-Process -Name $names) { if ($p.MainWindowHandle -ne 0) { [void][GL.Win]::ShowWindowAsync($p.MainWindowHandle, 7); $result = 'ok' } }
  } elseif ($line.StartsWith('pids:')) {
    $ids = $line.Substring(5).Split(',') | ForEach-Object { [int]$_ }
    $p = Get-Process -Id $ids | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
    if ($p -and (Front $p.MainWindowHandle)) { $result = 'ok' }
  } elseif ($line.StartsWith('haswindow:')) {
    $ids = $line.Substring(10).Split(',') | ForEach-Object { [int]$_ }
    if (Get-Process -Id $ids | Where-Object { $_.MainWindowHandle -ne 0 }) { $result = 'ok' }
  } elseif ($line.StartsWith('front:')) {
    # "front:<since ms>|<names>|<folder>": a program's window, only from a copy started after <since> and
    # (if given) run from a folder containing <folder>.
    $parts = $line.Substring(6).Split('|')
    $since = [DateTimeOffset]::FromUnixTimeMilliseconds([long]$parts[0]).LocalDateTime
    $p = Get-Process -Name $parts[1].Split(',') | Where-Object { $_.MainWindowHandle -ne 0 -and $_.StartTime -ge $since -and (-not $parts[2] -or $_.Path -like "*$($parts[2])*") } | Select-Object -First 1
    if ($p -and (Front $p.MainWindowHandle)) { $result = 'ok' }
  }
  [Console]::Out.WriteLine($result)
  [Console]::Out.Flush()
}
`

class ForegroundHelper {
  private ps: ChildProcess | null = null
  private waiting: ((ok: boolean) => void)[] = []

  private ensure(): ChildProcess {
    if (this.ps && this.ps.exitCode === null) return this.ps
    const ps = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], { windowsHide: true })
    readline.createInterface({ input: ps.stdout }).on('line', (line) => {
      if (line === 'ready') return
      this.waiting.shift()?.(line.trim() === 'ok')
    })
    ps.on('exit', () => {
      if (this.ps === ps) this.ps = null
      for (const w of this.waiting.splice(0)) w(false)
    })
    this.ps = ps
    return ps
  }

  /** Starts the helper ahead of time so the first switch is instant. */
  warmUp(): void {
    this.ensure()
  }

  private send(line: string): Promise<boolean> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 8000)
      this.waiting.push((ok) => {
        clearTimeout(timer)
        resolve(ok)
      })
      this.ensure().stdin?.write(`${line}\n`)
    })
  }

  /** Brings a window (native handle from BrowserWindow.getNativeWindowHandle) to the front. */
  window(handle: Buffer): Promise<boolean> {
    const hwnd = handle.length >= 8 ? handle.readBigUInt64LE(0) : BigInt(handle.readUInt32LE(0))
    return this.send(`hwnd:${hwnd}`)
  }

  /** Brings the main window of any of these processes to the front. */
  process(pids: number[]): Promise<boolean> {
    return this.send(`pids:${pids.join(',')}`)
  }

  /** Whether any of these processes has a window open yet (leaves it where it is). */
  hasWindow(pids: number[]): Promise<boolean> {
    return this.send(`haswindow:${pids.join(',')}`)
  }

  /**
   * Brings a program's window (by process name) to the front. `since`: only a copy started after this time;
   * `inFolder`: only one run from a folder whose path contains this.
   */
  program(names: string[], since = 0, inFolder = ''): Promise<boolean> {
    return this.send(`front:${since}|${names.join(',')}|${inFolder}`)
  }

  /** Minimizes the main windows of these programs (by process name) without stealing focus. */
  minimizeApps(names: string[]): Promise<boolean> {
    return this.send(`minimize:${names.join(',')}`)
  }

  stop(): void {
    this.ps?.kill()
  }
}

export const foreground = new ForegroundHelper()
