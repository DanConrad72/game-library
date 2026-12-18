// Console-style navigation: drive the app with a PS4/PS5/Xbox controller or the keyboard arrows.
// D-pad / left stick / arrows: move   A (✕) / Enter: select   B (◯) / Esc: back   LB/RB (L1/R1): switch tab

import { useEffect, useRef, useState } from 'react'
import { uiSound } from './sounds'

export type PadKind = 'playstation' | 'xbox' | 'nintendo' | 'other'

export function padKind(id: string): PadKind {
  const s = id.toLowerCase()
  if (s.includes('054c') || s.includes('dualshock') || s.includes('dualsense') || s.includes('wireless controller')) return 'playstation'
  if (s.includes('xinput') || s.includes('045e') || s.includes('xbox')) return 'xbox'
  if (s.includes('057e') || s.includes('pro controller')) return 'nintendo'
  return 'other'
}

type Dir = 'up' | 'down' | 'left' | 'right'

const FOCUSABLE = 'button:not([disabled]), input, select, [data-nav]'

/** The topmost open dialog (the last one in the page), or the whole page. */
function scope(): HTMLElement {
  const dialogs = document.querySelectorAll<HTMLElement>('[data-nav-scope="modal"]')
  return dialogs[dialogs.length - 1] ?? document.body
}

function candidates(): HTMLElement[] {
  return Array.from(scope().querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => {
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0 && !el.closest('[aria-hidden="true"]') && !el.closest('[data-nav-skip]')
  })
}

export function focusEl(el: HTMLElement | null | undefined): boolean {
  if (!el) return false
  el.focus({ preventScroll: !!el.closest('[data-nav-noscroll]') })
  if (!el.closest('[data-nav-noscroll]')) el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
  return true
}

/** Focuses the page's preferred starting point ([data-nav-start]), else the first item. */
export function focusPage(): boolean {
  const main = document.querySelector('.main')
  const start = document.querySelector<HTMLElement>('[data-nav-start]')
  if (start && focusEl(start)) return true
  const inMain = candidates().filter((el) => main?.contains(el))
  return focusEl(inMain[0])
}

/**
 * The item to move to from `current` in a direction, the way a console menu does it:
 *  1. Prefer items in the same row (for left/right) or the same column (for up/down) — the closest one.
 *  2. Only if there's none, take the nearest item in that direction overall.
 */
/** Where an item sits for navigation: a [data-nav-box] container (e.g. a settings row) stands in for its control. */
function navRect(el: HTMLElement): DOMRect {
  return (el.closest<HTMLElement>('[data-nav-box]') ?? el).getBoundingClientRect()
}

export function nearestInDirection(current: HTMLElement, list: HTMLElement[], dir: Dir): HTMLElement | null {
  const a = navRect(current)
  const ax = a.left + a.width / 2
  const ay = a.top + a.height / 2
  const horizontal = dir === 'left' || dir === 'right'
  let inLine: { el: HTMLElement; score: number } | null = null
  const beyond: { el: HTMLElement; gap: number; off: number }[] = []
  // Pages laid out in columns ([data-nav-col]): left/right may cross to the other column.
  const col = current.closest('[data-nav-col]')
  let across: { el: HTMLElement; score: number } | null = null
  for (const el of list) {
    if (el === current) continue
    const b = navRect(el)
    const bx = b.left + b.width / 2
    const by = b.top + b.height / 2
    // Must actually lie in that direction (by its centre).
    const ahead = dir === 'left' ? ax - bx : dir === 'right' ? bx - ax : dir === 'up' ? ay - by : by - ay
    if (ahead <= 4) continue
    // Gap between the facing edges (0 if they touch or overlap).
    const gap = Math.max(0, dir === 'left' ? a.left - b.right : dir === 'right' ? b.left - a.right : dir === 'up' ? a.top - b.bottom : b.top - a.bottom)
    const sameLine = horizontal ? b.top < a.bottom - 2 && b.bottom > a.top + 2 : b.left < a.right - 2 && b.right > a.left + 2
    const offAxis = horizontal ? Math.abs(by - ay) : Math.abs(bx - ax)
    if (sameLine) {
      const score = gap + offAxis * 0.3
      if (!inLine || score < inLine.score) inLine = { el, score }
    } else if (!horizontal) {
      const nearX = Math.max(b.left, Math.min(ax, b.right))
      beyond.push({ el, gap, off: Math.abs(nearX - ax) })
    } else if (col) {
      const other = el.closest('[data-nav-col]')
      if (other && other !== col) {
        // The item level with this one in the next column over.
        const score = offAxis + gap * 0.5
        if (!across || score < across.score) across = { el, score }
      }
    }
  }
  if (inLine) return inLine.el
  if (across) return across.el
  // Left/right never leave the row (like a console menu). Up/down go to the next row
  // in that direction, and pick the item in it that's closest sideways.
  if (!beyond.length) return null
  const nextRow = Math.min(...beyond.map((c) => c.gap))
  const row = beyond.filter((c) => c.gap <= nextRow + 24)
  return row.reduce((x, y) => (y.off < x.off ? y : x)).el
}

/** Moves focus to the nearest item in a direction (spatial navigation). */
export function moveFocus(dir: Dir): void {
  const list = candidates()
  if (!list.length) return
  const current = document.activeElement as HTMLElement | null
  if (!current || !list.includes(current)) {
    if (!focusPage()) focusEl(list[0])
    return
  }
  // Dropdowns: left/right pick the previous/next option (their pop-up menus can't be used with a controller).
  if (current instanceof HTMLSelectElement && (dir === 'left' || dir === 'right')) {
    const i = current.selectedIndex + (dir === 'right' ? 1 : -1)
    if (i >= 0 && i < current.options.length && !current.disabled) {
      current.selectedIndex = i
      current.dispatchEvent(new Event('change', { bubbles: true }))
      uiSound('move')
    }
    return
  }
  // Rows (like the home tiles) step through their items in order.
  const row = current.closest('[data-nav-row]')
  if (row && (dir === 'left' || dir === 'right')) {
    const items = list.filter((el) => row.contains(el))
    const i = items.indexOf(current) + (dir === 'right' ? 1 : -1)
    if (i >= 0 && i < items.length) {
      focusEl(items[i])
      uiSound('move')
      return
    }
    // At either end, carry on to whatever is that way (e.g. the next column); nothing there = stay.
  }
  // Stay within the page (or within the top bar) first: a scrolled page slides under the top bar, and its
  // tabs mustn't count as "just above". Only when nothing's left that way does up/down reach the other part.
  const main = document.querySelector('.main')
  const inMain = !!main?.contains(current)
  const sameArea = list.filter((el) => !!main?.contains(el) === inMain)
  const best = nearestInDirection(current, sameArea, dir) ?? (dir === 'up' || dir === 'down' ? nearestInDirection(current, list, dir) : null)
  // Leaving a row downwards goes to its main action (e.g. the tiles drop down to Play).
  // (Only rows that name a target with data-nav-down; others just move to the nearest item below.)
  const downTo = row && dir === 'down' ? row.getAttribute('data-nav-down') : null
  const exitTo = downTo ? document.querySelector<HTMLElement>(downTo) : null
  const target = exitTo && list.includes(exitTo) ? exitTo : best
  if (target) {
    // Entering a row lands on its remembered item (e.g. the selected game), not the nearest one.
    const enteringRow = target.closest('[data-nav-row]')
    const remembered = enteringRow && !enteringRow.contains(current) ? enteringRow.querySelector<HTMLElement>('[data-nav-current]') : null
    focusEl(remembered ?? target)
    uiSound('move')
  }
}

/** Puts focus back on the remembered item of the page's row (the selected game on Home). */
export function focusCurrentInRow(): boolean {
  return focusEl(document.querySelector<HTMLElement>('[data-nav-row] [data-nav-current]'))
}

// ---------------- controller test mode ----------------
// While the Controllers page is testing a controller, its presses only show in the test:
// they don't move around Game Library. Holding ○ for 2 seconds (or Esc) ends the test.

/** How long ○ must be held to end the test with the controller alone. */
export const TEST_EXIT_HOLD_MS = 2000
let testing = false
const testListeners = new Set<(on: boolean) => void>()

export const controllerTestOn = (): boolean => testing

export function setControllerTest(on: boolean): void {
  if (testing === on) return
  testing = on
  for (const fn of testListeners) fn(on)
}

/** Calls fn whenever the test starts or stops; returns the unsubscribe function. */
export function onControllerTest(fn: (on: boolean) => void): () => void {
  testListeners.add(fn)
  return () => testListeners.delete(fn)
}

interface Handlers {
  onBack: () => void
  onPrevTab: () => void
  onNextTab: () => void
}

/** Polls connected controllers and returns them (for the status indicator). */
export function useGamepadNav(handlers: Handlers): Gamepad[] {
  const [pads, setPads] = useState<Gamepad[]>([])
  const ref = useRef(handlers)
  ref.current = handlers

  useEffect(() => {
    let raf = 0
    const held = new Map<string, number>() // action -> next repeat time
    const update = (): void => {
      const next = (navigator.getGamepads?.() ?? []).filter((p): p is Gamepad => !!p && p.connected)
      const key = (l: Gamepad[]): string => l.map((p) => `${p.index}:${p.id}`).join('|')
      setPads((prev) => (key(prev) === key(next) ? prev : next))
    }
    window.addEventListener('gamepadconnected', update)
    window.addEventListener('gamepaddisconnected', update)
    update()
    // Using the mouse hides the controller highlight again.
    const mouse = (e: MouseEvent): void => {
      if (e.type === 'mousedown' || Math.abs(e.movementX) + Math.abs(e.movementY) > 2) {
        document.documentElement.classList.remove('pad-mode')
      }
    }
    window.addEventListener('mousemove', mouse)
    window.addEventListener('mousedown', mouse)

    // Keyboard: arrows move like the d-pad (except inside text fields), Esc goes back.
    const keys = (e: KeyboardEvent): void => {
      const typing = (e.target as HTMLElement | null)?.matches?.('input, select, textarea')
      const ARROWS: Record<string, Dir> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }
      const dir: Dir | undefined = ARROWS[e.key]
      if (dir && !(typing && (dir === 'left' || dir === 'right'))) {
        if (typing && (e.target as HTMLElement).matches('select')) return
        e.preventDefault()
        document.documentElement.classList.add('pad-mode')
        moveFocus(dir)
      } else if (e.key === 'Escape' && testing) {
        setControllerTest(false) // Esc ends a controller test instead of going back
      } else if (e.key === 'Escape' && !document.querySelector('[data-nav-scope="modal"]')) {
        ref.current.onBack()
      } else if (e.key === 'Enter' && !typing) {
        uiSound('select')
      }
    }
    window.addEventListener('keydown', keys)

    const fire = (action: string, active: boolean, repeat: boolean, run: () => void, now: number): void => {
      if (!active) {
        held.delete(action)
        return
      }
      const next = held.get(action)
      document.documentElement.classList.add('pad-mode') // show the focus highlight
      if (next === undefined) {
        run()
        held.set(action, now + (repeat ? 380 : Infinity))
      } else if (now >= next) {
        run()
        held.set(action, now + 110)
      }
    }

    let circleSince = 0 // when ○ went down during a test
    const loop = (now: number): void => {
      raf = requestAnimationFrame(loop)
      if (!document.hasFocus()) return
      const list = navigator.getGamepads?.() ?? []
      const pressed = (i: number): boolean => list.some((p) => p?.buttons[i]?.pressed)
      if (testing) {
        // Testing: presses only show in the test. Holding ○ ends it.
        if (!pressed(1)) circleSince = 0
        else if (!circleSince) circleSince = now
        else if (now - circleSince >= TEST_EXIT_HOLD_MS) {
          circleSince = 0
          setControllerTest(false)
        }
        // Whatever is still held when the test ends must be let go first, so it doesn't act straight away.
        for (const action of ['up', 'down', 'left', 'right', 'a', 'b', 'lb', 'rb']) held.set(action, Infinity)
        return
      }
      circleSince = 0
      const axis = (i: number): number => {
        for (const p of list) {
          const v = p?.axes[i] ?? 0
          if (Math.abs(v) > 0.55) return v
        }
        return 0
      }
      const lx = axis(0)
      const ly = axis(1)
      fire('up', pressed(12) || ly < 0, true, () => moveFocus('up'), now)
      fire('down', pressed(13) || ly > 0, true, () => moveFocus('down'), now)
      fire('left', pressed(14) || lx < 0, true, () => moveFocus('left'), now)
      fire('right', pressed(15) || lx > 0, true, () => moveFocus('right'), now)
      fire(
        'a',
        pressed(0),
        false,
        () => {
          uiSound('select')
          ;(document.activeElement as HTMLElement | null)?.click()
        },
        now
      )
      fire(
        'b',
        pressed(1),
        false,
        () => {
          uiSound('back')
          ref.current.onBack()
        },
        now
      )
      fire('lb', pressed(4), false, () => ref.current.onPrevTab(), now)
      fire('rb', pressed(5), false, () => ref.current.onNextTab(), now)
    }
    raf = requestAnimationFrame(loop)
    const poll = setInterval(update, 2000)
    return () => {
      cancelAnimationFrame(raf)
      clearInterval(poll)
      window.removeEventListener('gamepadconnected', update)
      window.removeEventListener('gamepaddisconnected', update)
      window.removeEventListener('mousemove', mouse)
      window.removeEventListener('mousedown', mouse)
      window.removeEventListener('keydown', keys)
    }
  }, [])

  return pads
}
