import { screen, type BrowserWindow } from 'electron'

/**
 * A frameless window gets neither its drag strip nor its resize borders from
 * the window manager — on Linux/Mutter a frameless Electron window is simply
 * not draggable or resizable by the mouse. So Slate drives both itself: the
 * renderer reports where a gesture started, and the loop here follows the
 * cursor and moves or resizes the window to match, at frame rate.
 */

export type ResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

export const RESIZE_EDGES: readonly ResizeEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']

// The same floor as the window's minWidth/minHeight.
const MIN_WIDTH = 280
const MIN_HEIGHT = 200

const FRAME_MS = 16

let timer: ReturnType<typeof setInterval> | null = null
let owner: BrowserWindow | null = null
let follow: ((cursor: { x: number; y: number }) => void) | null = null

function start(window: BrowserWindow, follow_: (cursor: { x: number; y: number }) => void): void {
  stop()
  owner = window
  follow = follow_
  timer = setInterval(() => {
    if (owner === null || owner.isDestroyed() || owner.isMaximized()) {
      stop()
      return
    }
    const cursor = screen.getCursorScreenPoint()
    follow?.(cursor)
  }, FRAME_MS)
}

/** Ends whatever gesture is running; safe to call when none is. */
export function stop(): void {
  if (timer !== null) clearInterval(timer)
  timer = null
  owner = null
  follow = null
}

export function beginMove(window: BrowserWindow): void {
  if (window.isMaximized() || window.isFullScreen()) return
  const origin = screen.getCursorScreenPoint()
  const bounds = window.getBounds()
  start(window, (cursor) => {
    window.setBounds({
      x: bounds.x + (cursor.x - origin.x),
      y: bounds.y + (cursor.y - origin.y),
      width: bounds.width,
      height: bounds.height
    })
  })
}

export function beginResize(window: BrowserWindow, edge: ResizeEdge): void {
  if (window.isMaximized() || window.isFullScreen()) return
  const origin = screen.getCursorScreenPoint()
  const bounds = window.getBounds()

  start(window, (cursor) => {
    const dx = cursor.x - origin.x
    const dy = cursor.y - origin.y
    let { x, y, width, height } = bounds

    if (edge.includes('e')) width = Math.max(MIN_WIDTH, bounds.width + dx)
    if (edge.includes('s')) height = Math.max(MIN_HEIGHT, bounds.height + dy)
    // The opposite edge stays put: growing past the minimum at the west or
    // north side pushes the origin along with it.
    if (edge.includes('w')) {
      width = Math.max(MIN_WIDTH, bounds.width - dx)
      x = bounds.x + bounds.width - width
    }
    if (edge.includes('n')) {
      height = Math.max(MIN_HEIGHT, bounds.height - dy)
      y = bounds.y + bounds.height - height
    }

    window.setBounds({ x, y, width, height })
  })
}

export function toggleMaximize(window: BrowserWindow): void {
  if (window.isMaximized()) window.unmaximize()
  else window.maximize()
}
