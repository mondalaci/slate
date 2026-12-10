/** What the renderer may ask of the main process, and what it is told back. */

export interface ShortcutState {
  /** The accelerator as stored (Electron notation, e.g. `CommandOrControl+Alt+Space`). */
  accelerator: string
  /** False when the accelerator could not be registered, e.g. another app owns it. */
  registered: boolean
}

export interface ShortcutResult {
  ok: boolean
  /** Why the shortcut was refused, when it was. */
  error?: string
}

/** Which border of the window a resize gesture took hold of. */
export type ResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

export interface WindowState {
  /** A maximized window fills the work area, so its corners are square. */
  maximized: boolean
}

export interface SlateApi {
  note: {
    /** The whole note, as it was last written to disk. */
    load: () => Promise<string>
    /** Write the note. Sent, not awaited: every keystroke must not wait on a disk. */
    save: (content: string) => void
  }
  settings: {
    get: () => Promise<ShortcutState>
    /** Try to claim the accelerator; the old one stays registered if this fails. */
    setShortcut: (accelerator: string) => Promise<ShortcutResult>
    /** The tray's Settings item was chosen. */
    onOpen: (handler: () => void) => () => void
  }
  window: {
    hide: () => void
    /** A drag on the title strip: the main process follows the cursor. */
    startDrag: () => void
    startResize: (edge: ResizeEdge) => void
    /** Pointer released, or the gesture was cancelled. */
    endGesture: () => void
    toggleMaximize: () => void
    /** The window's current state, for a renderer that has just started. */
    getState: () => Promise<WindowState>
    /** The window was maximized or unmaximized. */
    onMaximized: (handler: (maximized: boolean) => void) => () => void
    /** The window was raised (its global shortcut, or a second launch). */
    onShown: (handler: () => void) => () => void
    /** The window is about to hide: write the note out now, not on the next debounce. */
    onFlush: (handler: () => void) => () => void
  }
}
