// Soft console-style interface sounds (synthesized, no audio files).

let ctx: AudioContext | null = null
let enabled = (() => {
  try {
    return localStorage.getItem('ui.sounds') !== 'off'
  } catch {
    return true
  }
})()

export function soundsEnabled(): boolean {
  return enabled
}

export function setSoundsEnabled(on: boolean): void {
  enabled = on
  try {
    localStorage.setItem('ui.sounds', on ? 'on' : 'off')
  } catch {
    /* storage unavailable */
  }
}

export function uiSound(kind: 'move' | 'select' | 'back'): void {
  if (!enabled) return
  try {
    ctx ??= new AudioContext()
    if (ctx.state === 'suspended') void ctx.resume()
    const t = ctx.currentTime
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    const [from, to, len, vol] = kind === 'move' ? [1400, 1250, 0.05, 0.035] : kind === 'select' ? [880, 1320, 0.11, 0.06] : [700, 480, 0.1, 0.05]
    osc.type = 'sine'
    osc.frequency.setValueAtTime(from, t)
    osc.frequency.exponentialRampToValueAtTime(to, t + len)
    gain.gain.setValueAtTime(0.0001, t)
    gain.gain.exponentialRampToValueAtTime(vol, t + 0.008)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + len)
    osc.connect(gain).connect(ctx.destination)
    osc.start(t)
    osc.stop(t + len + 0.02)
  } catch {
    /* audio unavailable */
  }
}
