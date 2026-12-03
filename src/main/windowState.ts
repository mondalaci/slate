import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app, screen, type BrowserWindow, type Rectangle } from 'electron'

// Where the window opens the first time. A note panel, not a document window.
const DEFAULT_WIDTH = 560
const DEFAULT_HEIGHT = 680

// How much of the window must land on a display for its position to be kept.
const MIN_VISIBLE = 80

// A move or a resize is a stream of events — dragging an edge emits one per
// frame — so only the settled geometry is written out.
const SAVE_DEBOUNCE_MS = 400

export interface RestoredBounds {
  width: number
  height: number
  /** null to let Electron place the window (centred) instead. */
  x: number | null
  y: number | null
}

function statePath(): string {
  return join(app.getPath('userData'), 'window-state.json')
}

function readBounds(): Rectangle | null {
  try {
    const parsed = JSON.parse(readFileSync(statePath(), 'utf8')) as Partial<Rectangle>
    const numbers = [parsed.x, parsed.y, parsed.width, parsed.height]
    if (!numbers.every((value) => typeof value === 'number' && Number.isFinite(value))) return null
    const { x, y, width, height } = parsed as Rectangle
    if (width < 1 || height < 1) return null
    return { x, y, width, height }
  } catch {
    return null
  }
}

function writeBounds(bounds: Rectangle): void {
  const file = statePath()
  const temp = `${file}.tmp`
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(temp, JSON.stringify(bounds))
    renameSync(temp, file)
  } catch (error) {
    console.error('Slate: the window geometry could not be written:', error)
  }
}

function overlap(a: Rectangle, b: Rectangle): { width: number; height: number } {
  return {
    width: Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
    height: Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  }
}

/**
 * The geometry to open with: the last one, unless the display it was on is
 * gone. A window restored onto a coordinate no display covers is one the user
 * cannot reach, so its position is dropped — the size is kept, clamped so it
 * fits the primary display.
 */
export function restoreBounds(): RestoredBounds {
  const saved = readBounds()
  if (!saved) {
    return { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, x: null, y: null }
  }

  const displays = screen.getAllDisplays()
  const host = displays.find((display) => {
    const { width, height } = overlap(display.workArea, saved)
    return width >= Math.min(MIN_VISIBLE, saved.width) && height >= Math.min(MIN_VISIBLE, saved.height)
  })

  if (!host) {
    const { workArea } = screen.getPrimaryDisplay()
    return {
      width: Math.min(saved.width, workArea.width),
      height: Math.min(saved.height, workArea.height),
      x: null,
      y: null
    }
  }

  return {
    width: Math.min(saved.width, host.workArea.width),
    height: Math.min(saved.height, host.workArea.height),
    x: saved.x,
    y: saved.y
  }
}

/**
 * Keep the window's geometry on disk, so the next launch opens where the last
 * one was left. A maximized or minimized window keeps the geometry it had
 * before, which is the one worth coming back to.
 */
export function trackWindowBounds(window: BrowserWindow): void {
  let timer: ReturnType<typeof setTimeout> | null = null

  const capture = (): void => {
    if (window.isDestroyed()) return
    if (window.isMaximized() || window.isMinimized() || window.isFullScreen()) return
    writeBounds(window.getBounds())
  }

  const schedule = (): void => {
    if (timer !== null) return
    timer = setTimeout(() => {
      timer = null
      capture()
    }, SAVE_DEBOUNCE_MS)
  }

  const flush = (): void => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    capture()
  }

  window.on('resize', schedule)
  window.on('move', schedule)
  // The last geometry before the window goes, so a move made within the
  // debounce window of closing is not the one change that gets lost.
  window.on('close', flush)
}
