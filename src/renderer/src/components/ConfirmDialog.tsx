import { useEffect, useRef } from 'react'

export interface Confirm {
  title: string
  message: string
  confirmLabel: string
  danger?: boolean
  onConfirm: () => void
}

/** A small yes/no dialog that works with the controller (✕ confirm, ○ cancel), keyboard and mouse. */
export default function ConfirmDialog({ confirm, onCancel }: { confirm: Confirm; onCancel: () => void }): JSX.Element {
  const cancelRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    // Start on "Cancel" so an accidental press never closes a game.
    const opener = document.activeElement as HTMLElement | null
    cancelRef.current?.focus()
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      if (opener?.isConnected) opener.focus()
    }
  }, [])
  return (
    <div className="modal-backdrop confirm-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="confirm" data-nav-scope="modal" role="alertdialog" aria-label={confirm.title}>
        <h2>{confirm.title}</h2>
        <p>{confirm.message}</p>
        <div className="confirm-actions">
          <button className={`btn-play ${confirm.danger ? 'btn-play-danger' : ''}`} onClick={confirm.onConfirm}>
            {confirm.confirmLabel}
          </button>
          <button ref={cancelRef} className="btn-pill" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  )
}
