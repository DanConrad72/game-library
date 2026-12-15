import { memo, useEffect, useRef, useState } from 'react'
import type { Game } from '../../../shared/types'
import { heroArt, titleHue } from '../art'

interface Layer {
  key: number
  src: string | null
  /** Cover art stretched to fill: shown blurred so it doesn't look pixelated. */
  soft: boolean
  hue: number
}

/** Loads the first image in the list that works. */
function firstWorking(urls: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    const tryAt = (i: number): void => {
      if (i >= urls.length) return resolve(null)
      const img = new Image()
      img.onload = () => resolve(urls[i])
      img.onerror = () => tryAt(i + 1)
      img.src = urls[i]
    }
    tryAt(0)
  })
}

/** Full-screen artwork of the selected game, cross-fading when the selection changes. */
function HeroBackdrop({ game, dim }: { game: Game | null; dim: boolean }): JSX.Element {
  const [layers, setLayers] = useState<Layer[]>([])
  const counter = useRef(0)

  useEffect(() => {
    if (!game) return
    let cancelled = false
    // Wait a moment so scrolling quickly past games doesn't load every one.
    const timer = setTimeout(async () => {
      const hero = await firstWorking(heroArt(game))
      const src = hero ?? (await firstWorking(game.covers))
      if (cancelled) return
      const layer: Layer = { key: ++counter.current, src, soft: !hero, hue: titleHue(game.title) }
      setLayers((prev) => [...prev.slice(-1), layer])
    }, 140)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [game?.id])

  return (
    <div className={`backdrop ${dim ? 'backdrop-dim' : ''}`} aria-hidden="true">
      {layers.map((l, i) => (
        <div key={l.key} className={`backdrop-layer ${i === layers.length - 1 ? 'in' : 'out'}`}>
          {l.src ? (
            <img className={l.soft ? 'soft' : ''} src={l.src} alt="" draggable={false} />
          ) : (
            <div className="backdrop-fill" style={{ background: `radial-gradient(circle at 70% 30%, hsl(${l.hue} 45% 32%), hsl(${(l.hue + 40) % 360} 50% 8%))` }} />
          )}
        </div>
      ))}
      <div className="backdrop-shade" />
    </div>
  )
}

export default memo(HeroBackdrop)
