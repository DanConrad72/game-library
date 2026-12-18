import { useEffect, useRef, useState } from 'react'
import { useMotion } from '../motion'
import PanelIcon from './PanelIcon'

const AIM_PX_PER_DEGREE = 7
const GYRO_DEADZONE = 0.6 // °/s, ignores sensor noise while the controller is still
const BAR_MAX = { gyro: 400, accel: 2 }

/** Live gyroscope + accelerometer test for PlayStation controllers. */
/** `bare`: without its own card (shown inside another one). */
export default function GyroTest({ bare = false }: { bare?: boolean }): JSX.Element {
  const { status, sample, rate, start, stop } = useMotion()
  const [ds4Running, setDs4Running] = useState(false)
  const [closing, setClosing] = useState(false)

  const modelRef = useRef<HTMLDivElement>(null)
  const dotRef = useRef<HTMLDivElement>(null)
  const aimRef = useRef<HTMLDivElement>(null)
  const readoutRef = useRef<HTMLDivElement>(null)
  const pose = useRef({ pitch: 0, roll: 0, yaw: 0, x: 0, y: 0, last: 0 })

  // Connect when the page opens.
  useEffect(() => {
    start()
    window.api.isDs4Running().then(setDs4Running)
  }, [start])

  const recenter = (): void => {
    pose.current.yaw = 0
    pose.current.x = 0
    pose.current.y = 0
  }

  // Animation loop: read the latest sample, update the 3D model, aim dot and numbers.
  useEffect(() => {
    if (status.state !== 'live') return
    let raf = 0
    const loop = (): void => {
      raf = requestAnimationFrame(loop)
      const s = sample.current
      if (!s) return
      const p = pose.current
      const now = s.time
      const dt = p.last ? Math.min(Math.max((now - p.last) / 1000, 0), 0.05) : 0
      p.last = now
      const [gx, gy, gz] = s.gyro.map((v) => (Math.abs(v) < GYRO_DEADZONE ? 0 : v))
      const [ax, ay, az] = s.accel

      // Tilt comes from gravity (accelerometer), smoothed; turning comes from the gyro.
      const accPitch = (Math.atan2(az, ay) * 180) / Math.PI
      const accRoll = (Math.atan2(ax, ay) * 180) / Math.PI
      p.pitch += (accPitch - p.pitch) * 0.15
      p.roll += (accRoll - p.roll) * 0.15
      p.yaw += gy * dt

      // Gyro aiming: rotation speed moves the dot, like gyro aim in games.
      const box = aimRef.current
      if (box) {
        const maxX = box.clientWidth / 2 - 10
        const maxY = box.clientHeight / 2 - 10
        p.x = Math.max(-maxX, Math.min(maxX, p.x - gy * dt * AIM_PX_PER_DEGREE))
        p.y = Math.max(-maxY, Math.min(maxY, p.y - gx * dt * AIM_PX_PER_DEGREE))
      }

      if (modelRef.current) {
        modelRef.current.style.transform = `rotateZ(${-p.yaw}deg) rotateX(${p.pitch}deg) rotateY(${p.roll}deg)`
      }
      if (dotRef.current) dotRef.current.style.transform = `translate(${p.x}px, ${p.y}px)`

      const el = readoutRef.current
      if (el) {
        const rows = el.querySelectorAll<HTMLElement>('[data-axis]')
        const values = [...s.gyro, ...s.accel]
        rows.forEach((row, i) => {
          const v = values[i]
          const isGyro = i < 3
          const max = isGyro ? BAR_MAX.gyro : BAR_MAX.accel
          const w = Math.min(Math.abs(v) / max, 1) * 50
          const fill = row.querySelector<HTMLElement>('.axis-fill')!
          fill.style.width = `${w}%`
          fill.style.left = v < 0 ? `${50 - w}%` : '50%'
          row.querySelector<HTMLElement>('.axis-value')!.textContent = isGyro ? `${v.toFixed(0)} °/s` : `${v.toFixed(2)} g`
        })
        const rateEl = el.querySelector<HTMLElement>('[data-rate]')
        if (rateEl) rateEl.textContent = `${rate.current} updates/s`
      }
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [status.state, sample, rate])

  const closeDs4AndRetry = async (): Promise<void> => {
    setClosing(true)
    await window.api.closeDs4()
    setDs4Running(false)
    setClosing(false)
    await new Promise((r) => setTimeout(r, 1500)) // let Windows release the controller
    start()
  }

  const Box = bare ? 'div' : 'section'
  return (
    <Box className={bare ? 'gyro-bare' : 'panel'}>
      {bare ? (
        status.state === 'live' && (
          <p className="help">
            <span className="pill pill-ok">
              {status.name} · {status.connection}
            </span>
          </p>
        )
      ) : (
        <div className="panel-head">
          <h2>
            <PanelIcon name="motion" /> Motion sensor (gyro) test
          </h2>
          {status.state === 'live' && (
            <span className="pill pill-ok">
              {status.name} · {status.connection}
            </span>
          )}
        </div>
      )}

      {status.state === 'searching' && <p className="help">Looking for a PlayStation controller…</p>}
      {status.state === 'waiting' && <p className="help">Connected. Waiting for motion data… move the controller a little.</p>}
      {status.state === 'error' && <p className="help">Couldn't read the controller: {status.message}</p>}
      {status.state === 'not-found' && (
        <div className="gyro-missing">
          {ds4Running ? (
            <>
              <p className="help">
                DS4Windows is using your PS4 controller right now, so Game Library can't read its gyro. Close DS4Windows to run the test.
                (Game Library opens it again automatically the next time you play an Epic game.)
              </p>
              <button className="btn btn-primary" disabled={closing} onClick={closeDs4AndRetry}>
                {closing ? 'Closing DS4Windows…' : 'Close DS4Windows and test'}
              </button>
            </>
          ) : (
            <p className="help">
              No PlayStation controller found. Gyro testing works with PS4 and PS5 controllers (Xbox controllers have no gyro). Connect it
              by USB or Bluetooth, then press Try again.
            </p>
          )}
          <button className="btn" onClick={() => window.api.isDs4Running().then(setDs4Running).then(start)}>
            Try again
          </button>
        </div>
      )}

      {status.state === 'live' && (
        <>
          <p className="help">Tilt and turn your controller. The model follows it, and turning it moves the dot like gyro aiming.</p>
          <div className="gyro-stage">
            <div className="gyro-view">
              <div className="gyro-model" ref={modelRef}>
                <svg viewBox="20 110 216 120" width="220" aria-hidden="true">
                  <path
                    fill="#e8ebff"
                    d="M80 126 H176 C202 126 216 144 221 170 L226 196 C229 214 217 224 203 219 C193 215 186 206 179 198 H77 C70 206 63 215 53 219 C39 224 27 214 30 196 L35 170 C40 144 54 126 80 126 Z"
                  />
                  <rect x="64" y="157" width="38" height="13" rx="4" fill="#6d74ff" />
                  <rect x="76.5" y="144.5" width="13" height="38" rx="4" fill="#6d74ff" />
                  <circle cx="172" cy="152" r="9" fill="#8e5cff" />
                  <circle cx="191" cy="171" r="9" fill="#6d8bff" />
                  <circle cx="153" cy="171" r="9" fill="#6d8bff" />
                  <circle cx="172" cy="190" r="9" fill="#8e5cff" />
                </svg>
              </div>
              <span className="gyro-caption">Tilt</span>
            </div>
            <div className="gyro-aim" ref={aimRef}>
              <span className="gyro-cross" />
              <div className="gyro-dot" ref={dotRef} />
              <span className="gyro-caption">Gyro aim</span>
            </div>
          </div>

          <div className="gyro-readout" ref={readoutRef}>
            {['Gyro pitch', 'Gyro yaw', 'Gyro roll', 'Accel X', 'Accel Y', 'Accel Z'].map((label) => (
              <div className="axis" data-axis key={label}>
                <span className="axis-label">{label}</span>
                <span className="axis-bar">
                  <span className="axis-fill" />
                </span>
                <span className="axis-value">0</span>
              </div>
            ))}
            <div className="gyro-foot">
              <span className="help" data-rate />
              <div className="row">
                <button className="btn btn-small" onClick={recenter}>
                  Recenter
                </button>
                <button className="btn btn-small" onClick={stop}>
                  Stop
                </button>
              </div>
            </div>
          </div>
          <p className="help">
            When the controller lies still, gyro values should sit near 0 and one Accel value near 1 g (that's gravity). If a value stays
            stuck at 0 while you move it, that sensor may be faulty.
          </p>
        </>
      )}

      {status.state === 'idle' && (
        <button className="btn btn-primary" onClick={start}>
          Start gyro test
        </button>
      )}
    </Box>
  )
}
