// Phone controllers: up to 4 phones on the same Wi-Fi become game controllers.
//
// - A small web server on the local network serves the controller page. Each player slot has its own
//   private link (a random token in the URL), shown as a QR code in Game Library.
// - Button presses arrive over a WebSocket and go to PadBridge, which plugs a virtual controller into
//   Windows through the ViGEmBus driver — games see a real controller.
// - Controller type: a PS4 controller (DualShock 4), or an Xbox controller (XInput). In "auto", phones
//   become Xbox controllers while DS4Windows runs — DS4Windows turns a real PS4 controller into an Xbox one,
//   so then everyone shows up to games as the same kind of controller (and XInput-only games see them all).
// - Rumble, light-bar colour and the player number a game assigns go back to the phone.

import { spawn, execFile, type ChildProcess } from 'child_process'
import { engineRunning, engineStatus, requestEngineReplug } from './padEngine'
import { randomBytes } from 'crypto'
import { app } from 'electron'
import http from 'http'
import os from 'os'
import path from 'path'
import readline from 'readline'
import QRCode from 'qrcode'
import { WebSocketServer, type WebSocket } from 'ws'
import padHtml from './phone/pad.html?raw'
import type { PhonePadKind, PhonePadType, PhonePadsView, PhoneSlot } from '../shared/types'
import { readCache, writeCache } from './store'

export const PHONE_PORT = 47820
const SLOTS = 4
const CONFIG = 'phone-pads.json'
/** Keep the virtual controller plugged in this long after a phone drops (screen lock, Wi-Fi blip). */
const GRACE_MS = 15_000
/** Release everything if a phone goes quiet (it sends its state at least once a second). */
const SILENT_MS = 3_000
/** Player colours, like a PS4 assigns them. */
export const PLAYER_COLORS = ['#3d7bff', '#ff4d5a', '#3ecf6e', '#ff6fc8']
const FIREWALL_RULE = 'Game Library phone controllers'

interface Config {
  enabled: boolean
  tokens: string[]
  padType: PhonePadType
}

interface Live {
  ws: WebSocket | null
  device: string | null
  since: number
  lastMessage: number
  /** The kind of virtual controller plugged in for this phone, or null if none. */
  plugged: PhonePadKind | null
  unplugTimer: NodeJS.Timeout | null
  /** Player number the game/Windows gave the controller (Xbox controllers report it). */
  gamePlayer: number | null
}

const newToken = (): string => randomBytes(12).toString('base64url')

/** This PC's address on the home network (Wi-Fi or Ethernet, not VPN or virtual adapters). */
function lanAddress(): string | null {
  const candidates: { name: string; address: string }[] = []
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family !== 'IPv4' || a.internal || a.address.startsWith('169.254.')) continue
      candidates.push({ name, address: a.address })
    }
  }
  const virtual = /vEthernet|VirtualBox|VMware|Hyper-V|WSL|Loopback|Tailscale|ZeroTier|VPN/i
  const privateNet = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/
  const ranked = candidates.sort((a, b) => {
    const score = (c: { name: string; address: string }): number =>
      (virtual.test(c.name) ? 0 : 4) + (privateNet.test(c.address) ? 2 : 0) + (/wi-?fi|wlan|ethernet/i.test(c.name) ? 1 : 0)
    return score(b) - score(a)
  })
  return ranked[0]?.address ?? null
}

/** A short, friendly name for the phone from its browser's user agent. */
function deviceName(ua: string): string {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? (ua.match(/Android [^;]+;\s*([^;)]+?)(?: Build|\))/)?.[1] ?? 'Android') : 'Phone'
  const browser = /CriOS|Chrome/.test(ua) ? 'Chrome' : /FxiOS|Firefox/.test(ua) ? 'Firefox' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Safari/.test(ua) ? 'Safari' : ''
  return browser ? `${os} · ${browser}` : os
}

function run(file: string, args: string[]): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) =>
    execFile(file, args, { windowsHide: true }, (err, stdout) => resolve({ ok: !err, out: String(stdout ?? '') }))
  )
}

export class PhonePads {
  private config: Config
  private server: http.Server | null = null
  private wss: WebSocketServer | null = null
  private bridge: ChildProcess | null = null
  private bridgeReady = false
  private live = new Map<number, Live>()
  private error: string | null = null
  private firewallAllowed: boolean | null = null
  private qrCache = new Map<string, string>()
  private ds4WindowsRunning = false
  private ds4wTimer: NodeJS.Timeout | null = null
  /** When real controllers were last put ahead of the phones (not retried for a while, in case it can't work). */
  private lastReorder = 0

  constructor(private onChange: () => void) {
    const saved = readCache<Partial<Config>>(CONFIG, {})
    const tokens = Array.from({ length: SLOTS }, (_, i) => saved.tokens?.[i] || newToken())
    const padType: PhonePadType = saved.padType === 'ds4' || saved.padType === 'x360' ? saved.padType : 'auto'
    this.config = { enabled: !!saved.enabled, tokens, padType }
    this.save()
  }

  private save(): void {
    writeCache(CONFIG, this.config)
  }

  /** Starts serving if phone controllers were left on last time. */
  init(): void {
    if (this.config.enabled) void this.start()
    void this.checkFirewall()
  }

  async view(): Promise<PhonePadsView> {
    const address = lanAddress()
    const slots: PhoneSlot[] = []
    for (let i = 0; i < SLOTS; i++) {
      const url = address ? `http://${address}:${PHONE_PORT}/p/${this.config.tokens[i]}` : ''
      const l = this.live.get(i + 1)
      slots.push({
        slot: i + 1,
        url,
        qr: url ? await this.qr(url) : '',
        connected: !!l?.ws,
        device: l?.device ?? null,
        since: l?.ws ? l.since : null,
        kind: l?.plugged ?? null,
        gamePlayer: l?.gamePlayer ?? null
      })
    }
    return {
      enabled: this.config.enabled,
      running: !!this.server,
      address,
      port: PHONE_PORT,
      slots,
      error: this.error,
      firewallAllowed: this.firewallAllowed,
      padType: this.config.padType,
      kind: this.kind(),
      ds4WindowsRunning: this.ds4WindowsRunning
    }
  }

  /** Which controller phones should be right now. */
  private kind(): PhonePadKind {
    if (this.config.padType !== 'auto') return this.config.padType
    return this.ds4WindowsRunning ? 'x360' : 'ds4'
  }

  setPadType(type: PhonePadType): void {
    this.config.padType = type
    this.save()
    this.applyKind()
    this.onChange()
  }

  /** Re-plugs connected phones as the right kind of controller (after the setting or DS4Windows changed). */
  private applyKind(): void {
    const kind = this.kind()
    for (const [slot, l] of [...this.live.entries()].sort((a, b) => a[0] - b[0])) {
      if (!l.plugged || l.plugged === kind) continue
      this.send(`D ${slot}`)
      this.send(`C ${slot} ${kind}`)
      l.plugged = kind
      l.gamePlayer = null
      this.release(slot)
      l.ws?.send(`KIND ${kind}`)
    }
  }

  /** PS4 controller support (DS4Windows or Game Library's own) decides the automatic type, so keep an eye on it. */
  private watchDs4Windows(): void {
    if (this.ds4wTimer) return
    const check = async (): Promise<void> => {
      const r = await run('tasklist', ['/FI', 'IMAGENAME eq DS4Windows.exe', '/NH'])
      // Game Library's own PS4 controller support makes Xbox controllers too.
      const running = /DS4Windows\.exe/i.test(r.out) || engineRunning()
      if (running !== this.ds4WindowsRunning) {
        this.ds4WindowsRunning = running
        this.applyKind()
        this.onChange()
      }
      void this.realControllersFirst()
    }
    void check()
    this.ds4wTimer = setInterval(() => void check(), 4000)
  }

  /**
   * A PS4 controller that's connected is Player 1 (then 2, ...), and phones come after it. Windows numbers Xbox
   * controllers in the order they're plugged in, so a phone plugged in before the controller (or before Game
   * Library's controller support started) would take Player 1. Then: unplug the phones, have the engine re-plug
   * the real controllers (they take the lowest numbers), and plug the phones back in.
   */
  private async realControllersFirst(): Promise<void> {
    const status = engineStatus()
    if (!status || Date.now() - this.lastReorder < 30_000) return
    const realPlayers = status.pads.map((p) => p.player ?? 0).filter((n) => n > 0)
    const phones = [...this.live.entries()].filter(([, l]) => l.plugged === 'x360').sort((a, b) => a[0] - b[0])
    const ahead = phones.some(([, l]) => l.gamePlayer && realPlayers.some((n) => l.gamePlayer! < n))
    if (!realPlayers.length || !ahead) return
    this.lastReorder = Date.now()
    for (const [slot, l] of phones) {
      this.send(`D ${slot}`)
      l.plugged = null
      l.gamePlayer = null
    }
    await new Promise((r) => setTimeout(r, 400))
    requestEngineReplug()
    // Wait for the real controllers to come back (with their new numbers), then plug the phones in after them.
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 250))
      const pads = engineStatus()?.pads ?? []
      if (pads.length && pads.every((p) => (p.player ?? 0) > 0 && p.player! <= pads.length)) break
    }
    for (const [slot, l] of phones) {
      if (this.live.get(slot) !== l || l.plugged) continue // gone, or already back
      l.plugged = 'x360'
      this.send(`C ${slot} x360`)
      this.release(slot)
      l.ws?.send('KIND x360')
    }
    this.onChange()
  }

  private async qr(url: string): Promise<string> {
    const hit = this.qrCache.get(url)
    if (hit) return hit
    const svg = await QRCode.toString(url, {
      type: 'svg',
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#0a0d18', light: '#ffffff' }
    })
    const dataUrl = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
    this.qrCache.set(url, dataUrl)
    return dataUrl
  }

  async setEnabled(on: boolean): Promise<void> {
    this.config.enabled = on
    this.save()
    if (on) await this.start()
    else this.stop()
    this.onChange()
  }

  /** Makes a new private link for a player (the old QR code stops working). */
  resetLink(slot: number): void {
    this.config.tokens[slot - 1] = newToken()
    this.save()
    this.kick(slot, 'This link was replaced. Scan the new QR code in Game Library.')
    this.onChange()
  }

  disconnect(slot: number): void {
    this.kick(slot, 'Disconnected from Game Library.')
    this.onChange()
  }

  private kick(slot: number, why: string): void {
    const l = this.live.get(slot)
    if (!l?.ws) return
    try {
      l.ws.send(`BYE ${why}`)
    } catch {
      /* already gone */
    }
    l.ws.close()
  }

  // ------------------------------------------------------------ server

  private async start(): Promise<void> {
    if (this.server) return
    this.error = null
    this.watchDs4Windows()
    this.startBridge()
    const server = http.createServer((req, res) => this.handleHttp(req, res))
    const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 })
    server.on('upgrade', (req, socket, head) => {
      const slot = this.slotFor(req.url ?? '', '/ws/')
      if (!slot || !this.bridgeReady) {
        socket.destroy()
        return
      }
      wss.handleUpgrade(req, socket, head, (ws) => this.attach(slot, ws, deviceName(String(req.headers['user-agent'] ?? ''))))
    })
    await new Promise<void>((resolve) => {
      server.once('error', (e: NodeJS.ErrnoException) => {
        this.error = e.code === 'EADDRINUSE' ? `Port ${PHONE_PORT} is already used by another program.` : `Couldn't start: ${e.message}`
        this.server = null
        resolve()
      })
      server.listen(PHONE_PORT, '0.0.0.0', () => {
        this.server = server
        this.wss = wss
        resolve()
      })
    })
    this.onChange()
  }

  private stop(): void {
    for (const slot of [...this.live.keys()]) {
      this.kick(slot, 'Phone controllers were turned off in Game Library.')
      this.unplug(slot)
    }
    this.wss?.close()
    this.server?.close()
    this.server = null
    this.wss = null
    this.bridge?.stdin?.end()
    this.bridge = null
    this.bridgeReady = false
    if (this.ds4wTimer) clearInterval(this.ds4wTimer)
    this.ds4wTimer = null
  }

  shutdown(): void {
    this.stop()
  }

  /** Which player a /p/<token> or /ws/<token> URL belongs to. */
  private slotFor(url: string, prefix: string): number | null {
    if (!url.startsWith(prefix)) return null
    const token = url.slice(prefix.length).split(/[?#/]/)[0]
    const i = this.config.tokens.indexOf(token)
    return i >= 0 ? i + 1 : null
  }

  private handleHttp(req: http.IncomingMessage, res: http.ServerResponse): void {
    const slot = this.slotFor(req.url ?? '', '/p/')
    if (req.method !== 'GET' || !slot) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('This controller link is not valid any more. Scan the QR code in Game Library again.')
      return
    }
    const html = padHtml
      .replaceAll('__SLOT__', String(slot))
      .replaceAll('__TOKEN__', this.config.tokens[slot - 1])
      .replaceAll('__COLOR__', PLAYER_COLORS[slot - 1])
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
    res.end(html)
  }

  // ------------------------------------------------------------ phones

  private attach(slot: number, ws: WebSocket, device: string): void {
    // A second phone on the same link takes over the slot.
    const prev = this.live.get(slot)
    if (prev?.ws) {
      try {
        prev.ws.send('BYE Another phone connected as this player.')
      } catch {
        /* ignore */
      }
      prev.ws.close()
    }
    if (prev?.unplugTimer) clearTimeout(prev.unplugTimer)
    const l: Live = {
      ws,
      device,
      since: prev?.plugged ? prev.since : Date.now(),
      lastMessage: Date.now(),
      plugged: prev?.plugged ?? null,
      unplugTimer: null,
      gamePlayer: prev?.gamePlayer ?? null
    }
    this.live.set(slot, l)
    if (l.plugged && l.plugged !== this.kind()) {
      this.send(`D ${slot}`)
      l.plugged = null
    }
    if (!l.plugged) {
      l.plugged = this.kind()
      this.send(`C ${slot} ${l.plugged}`)
    }
    // Tell the phone what it is now (it shows "Xbox mode" and, once known, the game's player number).
    ws.send(`KIND ${l.plugged}`)
    if (l.gamePlayer) ws.send(`PLAYER ${l.gamePlayer}`)
    ws.on('message', (data) => {
      l.lastMessage = Date.now()
      const p = String(data).split(' ')
      if (p[0] !== 'S' || p.length < 6) return
      const buttons = parseInt(p[1], 16)
      const axes = p.slice(2, 6).map((v) => Math.max(0, Math.min(255, Number(v) | 0)))
      if (!Number.isFinite(buttons) || buttons < 0 || buttons >= 1 << 18) return
      this.send(`S ${slot} ${buttons.toString(16)} ${axes.join(' ')} 0 0`)
    })
    ws.on('close', () => {
      if (this.live.get(slot)?.ws !== ws) return // replaced by a newer connection
      l.ws = null
      this.release(slot)
      // Keep the controller plugged in for a moment, so a quick reconnect doesn't make the game lose it.
      l.unplugTimer = setTimeout(() => this.unplug(slot), GRACE_MS)
      this.onChange()
    })
    this.onChange()
  }

  /** All buttons up, sticks centred. */
  private release(slot: number): void {
    this.send(`S ${slot} 0 128 128 128 128 0 0`)
  }

  private unplug(slot: number): void {
    const l = this.live.get(slot)
    if (l?.unplugTimer) clearTimeout(l.unplugTimer)
    if (l?.plugged) this.send(`D ${slot}`)
    this.live.delete(slot)
    this.onChange()
  }

  /** Safety net: a phone that stopped talking (but didn't disconnect) mustn't leave a button held. */
  watchdog(): void {
    const now = Date.now()
    for (const [slot, l] of this.live) {
      if (l.ws && now - l.lastMessage > SILENT_MS) {
        this.release(slot)
        l.lastMessage = now
      }
    }
  }

  // ------------------------------------------------------------ PadBridge (virtual controllers)

  private bridgePath(): string {
    return app.isPackaged
      ? path.join(process.resourcesPath, 'padbridge', 'PadBridge.exe')
      : path.join(app.getAppPath(), 'build', 'padbridge', 'PadBridge.exe')
  }

  private startBridge(): void {
    if (this.bridge) return
    const bridge = spawn(this.bridgePath(), [], { windowsHide: true })
    this.bridge = bridge
    bridge.on('error', () => {
      this.error = 'The controller helper (PadBridge) could not start.'
      this.onChange()
    })
    readline.createInterface({ input: bridge.stdout }).on('line', (line) => {
      const p = line.split(' ')
      if (p[0] === 'READY') {
        this.bridgeReady = true
        this.onChange()
      } else if (p[0] === 'FB') {
        const l = this.live.get(Number(p[1]))
        l?.ws?.send(`FB ${p.slice(2, 7).join(' ')}`)
        // Xbox controllers learn their player number (0-3) from Windows.
        const led = Number(p[7])
        if (l && Number.isInteger(led) && led >= 0 && led <= 3 && l.gamePlayer !== led + 1) {
          l.gamePlayer = led + 1
          l.ws?.send(`PLAYER ${l.gamePlayer}`)
          this.onChange()
        }
      } else if (p[0] === 'ERR') {
        this.error =
          p[1] === '-'
            ? 'Virtual controllers need the ViGEmBus driver (it comes with DS4Windows).'
            : `Controller ${p[1]}: ${p.slice(2).join(' ')}`
        this.onChange()
      }
    })
    bridge.on('exit', () => {
      if (this.bridge !== bridge) return
      this.bridge = null
      this.bridgeReady = false
      for (const l of this.live.values()) l.plugged = null
      // Restart it if phone controllers are still on (and it didn't fail straight away).
      if (this.config.enabled && !this.error) setTimeout(() => this.config.enabled && this.startBridge(), 2000)
    })
  }

  private send(line: string): void {
    if (!this.bridge?.stdin?.writable) return
    this.bridge.stdin.write(`${line}\n`)
  }

  // ------------------------------------------------------------ Windows Firewall

  async checkFirewall(): Promise<void> {
    const r = await run('netsh', ['advfirewall', 'firewall', 'show', 'rule', `name=${FIREWALL_RULE}`])
    this.firewallAllowed = r.ok && r.out.includes(FIREWALL_RULE)
    this.onChange()
  }

  /** Adds an inbound rule for the controller port (Windows asks for permission). */
  async allowFirewall(): Promise<boolean> {
    const rule = `advfirewall firewall add rule name="${FIREWALL_RULE}" dir=in action=allow protocol=TCP localport=${PHONE_PORT} profile=any`
    await run('powershell', ['-NoProfile', '-Command', `Start-Process netsh -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList '${rule}'`])
    await this.checkFirewall()
    return !!this.firewallAllowed
  }
}
