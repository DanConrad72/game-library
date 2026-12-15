// Reads the gyroscope and accelerometer of PlayStation controllers over WebHID.
// (The standard Gamepad API only exposes buttons and sticks, not motion.)
//
// Supported: DualShock 4 (PS4) over USB and Bluetooth; DualSense (PS5) over USB and Bluetooth.

import { useCallback, useEffect, useRef, useState } from 'react'

const SONY = 0x054c
const DUALSENSE_IDS = new Set([0x0ce6, 0x0df2])

// Approximate sensor scales (good enough for a live test without per-device calibration).
const GYRO_PER_DPS = 16.4 // raw units per degree/second (±2000 °/s range)
const ACCEL_PER_G = 8192 // raw units per g

export interface MotionSample {
  /** Rotation speed in °/s: x = pitch, y = yaw, z = roll */
  gyro: [number, number, number]
  /** Acceleration in g (includes gravity) */
  accel: [number, number, number]
  time: number
}

export type MotionStatus =
  | { state: 'idle' }
  | { state: 'searching' }
  | { state: 'not-found' }
  | { state: 'waiting' } // connected, waiting for the controller to send motion data
  | { state: 'live'; name: string; connection: 'USB' | 'Bluetooth' }
  | { state: 'error'; message: string }

/** Where the motion values start inside an input report (report ID excluded). */
function motionOffset(reportId: number, length: number, dualSense: boolean): { offset: number; bt: boolean } | null {
  if (dualSense) {
    if (reportId === 0x01 && length >= 63) return { offset: 15, bt: false }
    if (reportId === 0x31 && length >= 70) return { offset: 16, bt: true }
    return null
  }
  if (reportId === 0x01 && length >= 63) return { offset: 12, bt: false }
  if (reportId === 0x11 && length >= 70) return { offset: 14, bt: true }
  return null // Bluetooth "basic" report without motion data
}

function isPlayStationPad(d: HIDDevice): boolean {
  return d.vendorId === SONY && d.collections.some((c) => c.usagePage === 0x01 && (c.usage === 0x05 || c.usage === 0x04))
}

/**
 * Connects to the first PlayStation controller and streams motion samples into a ref
 * (updated hundreds of times per second, so it is read in an animation loop rather than via state).
 */
export function useMotion(): {
  status: MotionStatus
  sample: React.MutableRefObject<MotionSample | null>
  rate: React.MutableRefObject<number>
  start: () => Promise<void>
  stop: () => void
} {
  const [status, setStatus] = useState<MotionStatus>({ state: 'idle' })
  const sample = useRef<MotionSample | null>(null)
  const rate = useRef(0)
  const deviceRef = useRef<HIDDevice | null>(null)
  const handlerRef = useRef<((e: HIDInputReportEvent) => void) | null>(null)

  const stop = useCallback(() => {
    const dev = deviceRef.current
    if (dev && handlerRef.current) dev.removeEventListener('inputreport', handlerRef.current)
    if (dev?.opened) dev.close().catch(() => undefined)
    deviceRef.current = null
    handlerRef.current = null
    sample.current = null
    setStatus({ state: 'idle' })
  }, [])

  const start = useCallback(async () => {
    stop()
    if (!('hid' in navigator)) {
      setStatus({ state: 'error', message: 'Raw controller access is not available.' })
      return
    }
    setStatus({ state: 'searching' })
    try {
      let dev = (await navigator.hid.getDevices()).find(isPlayStationPad)
      if (!dev) dev = (await navigator.hid.requestDevice({ filters: [{ vendorId: SONY }] }).catch(() => [])).find(isPlayStationPad)
      if (!dev) {
        setStatus({ state: 'not-found' })
        return
      }
      if (!dev.opened) await dev.open()
      deviceRef.current = dev
      const dualSense = DUALSENSE_IDS.has(dev.productId)
      const name = dualSense ? 'DualSense (PS5)' : 'DualShock 4 (PS4)'
      setStatus({ state: 'waiting' })

      let count = 0
      let windowStart = performance.now()
      let live = false
      const handler = (e: HIDInputReportEvent): void => {
        const pos = motionOffset(e.reportId, e.data.byteLength, dualSense)
        if (!pos) return
        const d = e.data
        const o = pos.offset
        sample.current = {
          gyro: [d.getInt16(o, true) / GYRO_PER_DPS, d.getInt16(o + 2, true) / GYRO_PER_DPS, d.getInt16(o + 4, true) / GYRO_PER_DPS],
          accel: [d.getInt16(o + 6, true) / ACCEL_PER_G, d.getInt16(o + 8, true) / ACCEL_PER_G, d.getInt16(o + 10, true) / ACCEL_PER_G],
          time: performance.now()
        }
        count++
        const now = performance.now()
        if (now - windowStart >= 1000) {
          rate.current = Math.round((count * 1000) / (now - windowStart))
          count = 0
          windowStart = now
        }
        if (!live) {
          live = true
          setStatus({ state: 'live', name, connection: pos.bt ? 'Bluetooth' : 'USB' })
        }
      }
      handlerRef.current = handler
      dev.addEventListener('inputreport', handler)

      // Over Bluetooth the controller only sends motion data after this feature report is read.
      await dev.receiveFeatureReport(dualSense ? 0x05 : 0x02).catch(() => undefined)
    } catch (e) {
      setStatus({ state: 'error', message: (e as Error).message })
    }
  }, [stop])

  useEffect(() => stop, [stop])

  return { status, sample, rate, start, stop }
}
