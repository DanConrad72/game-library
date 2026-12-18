// Line icons for page panels (same 24px stroke style as the top bar).

const paths: Record<string, JSX.Element> = {
  store: (
    <>
      <path d="M5 8h14l-1.2 11.2a1 1 0 0 1-1 .8H7.2a1 1 0 0 1-1-.8Z" />
      <path d="M9 10V7a3 3 0 0 1 6 0v3" />
    </>
  ),
  pad: (
    <>
      <path d="M7 7h10a5 5 0 0 1 4.8 6.4l-1.2 4.1a2.2 2.2 0 0 1-3.8.8L14.6 16H9.4l-2.2 2.3a2.2 2.2 0 0 1-3.8-.8l-1.2-4.1A5 5 0 0 1 7 7Z" />
      <path d="M7.5 10.5v3M6 12h3" />
      <circle cx="16" cy="11" r=".6" />
      <circle cx="17.5" cy="13" r=".6" />
    </>
  ),
  screen: (
    <>
      <rect x="3" y="4.5" width="18" height="12" rx="2" />
      <path d="M9 20h6M12 16.5V20" />
    </>
  ),
  play: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m10 8.5 5.5 3.5-5.5 3.5Z" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 12a8 8 0 1 1-2.3-5.6" />
      <path d="M20 4.5v4h-4" />
    </>
  ),
  phone: (
    <>
      <rect x="6.5" y="2.5" width="11" height="19" rx="2.5" />
      <path d="M10.5 18.5h3" />
    </>
  ),
  motion: (
    <>
      <path d="M12 3v3M12 18v3M3 12h3M18 12h3" />
      <circle cx="12" cy="12" r="5" />
      <circle cx="12" cy="12" r="1" />
    </>
  ),
  light: (
    <>
      <path d="M9 18h6M10 21h4" />
      <path d="M12 3a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.3 1.1 2.2h5c0-.9.4-1.7 1.1-2.2A6 6 0 0 0 12 3Z" />
    </>
  ),
  help: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.6 9.3a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.2-2.4 3.8" />
      <circle cx="12" cy="17" r=".6" />
    </>
  )
}

export type PanelIconName = keyof typeof paths

/** The small rounded icon tile at the start of a panel heading. `tint` colours the line art. */
export default function PanelIcon({ name, tint }: { name: PanelIconName; tint?: string }): JSX.Element {
  return (
    <span className="panel-icon" style={tint ? ({ '--icon': tint } as React.CSSProperties) : undefined}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {paths[name]}
      </svg>
    </span>
  )
}
