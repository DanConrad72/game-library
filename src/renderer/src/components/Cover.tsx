import { useEffect, useState } from 'react'

interface Props {
  covers: string[]
  title: string
  eager?: boolean
}

/** Tries each cover URL in turn; falls back to a generated title card. */
export default function Cover({ covers, title, eager }: Props): JSX.Element {
  const [index, setIndex] = useState(0)
  const [landscape, setLandscape] = useState(false)
  useEffect(() => {
    setIndex(0)
    setLandscape(false)
  }, [covers.join('|')])

  const src = covers[index]
  if (!src) {
    let hash = 0
    for (const ch of title) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0
    const hue = hash % 360
    return (
      <div className="cover cover-placeholder" style={{ background: `linear-gradient(160deg, hsl(${hue} 45% 28%), hsl(${(hue + 40) % 360} 50% 12%))` }}>
        <span>{title}</span>
      </div>
    )
  }

  return (
    <div className={`cover ${landscape ? 'cover-landscape' : ''}`}>
      {landscape && <img className="cover-bg" src={src} alt="" aria-hidden="true" />}
      <img
        className="cover-img"
        src={src}
        alt={title}
        loading={eager ? 'eager' : 'lazy'}
        draggable={false}
        onLoad={(e) => {
          const img = e.currentTarget
          setLandscape(img.naturalWidth > img.naturalHeight * 1.05)
        }}
        onError={() => setIndex((i) => i + 1)}
      />
    </div>
  )
}
