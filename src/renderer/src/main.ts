/** Slate's renderer: one textarea, one settings card, and the note autosaved. */

import type { Theme } from '@shared/api'

const isMac = navigator.userAgent.includes('Mac')

const DEFAULT_SHORTCUT = 'CommandOrControl+Alt+Space'

// How long typing must pause before the note is written out. Short enough that
// nothing is ever really at risk, long enough that a sentence is one write.
const SAVE_DEBOUNCE_MS = 250

function element<T extends HTMLElement>(selector: string): T {
  const found = document.querySelector<T>(selector)
  if (found === null) throw new Error(`Slate: missing element ${selector}`)
  return found
}

const titlebar = element<HTMLElement>('#titlebar')
const note = element<HTMLTextAreaElement>('#note')
const gear = element<HTMLButtonElement>('#settings-button')
const hideButton = element<HTMLButtonElement>('#hide-button')
const panel = element<HTMLElement>('#settings')
const themeGroup = element<HTMLElement>('#theme')
const themeButtons = Array.from(themeGroup.querySelectorAll<HTMLButtonElement>('button[data-theme]'))
const shortcutButton = element<HTMLButtonElement>('#shortcut')
const hint = element<HTMLParagraphElement>('#hint')
const statusLine = element<HTMLParagraphElement>('#status')
const resetButton = element<HTMLButtonElement>('#reset')
const doneButton = element<HTMLButtonElement>('#done')

let currentShortcut = DEFAULT_SHORTCUT
let currentTheme: Theme = 'dark'
let capturing = false
let saving: number | undefined
let statusTimer: number | undefined

/* ----------------------------------------------------------- window frame */

const RESIZE_EDGES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as const

/**
 * The window is frameless, so it has no drag strip and no resize borders of
 * its own: the strips are the `.resize` elements, and the title bar is the
 * handle. The main process follows the cursor once a gesture starts.
 */
for (const edge of RESIZE_EDGES) {
  const handle = document.createElement('div')
  handle.className = `resize resize-${edge}`
  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    window.slate.window.startResize(edge)
  })
  document.body.append(handle)
}

titlebar.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return
  if (event.target instanceof Element && event.target.closest('button') !== null) return
  window.slate.window.startDrag()
})

titlebar.addEventListener('dblclick', (event) => {
  if (event.target instanceof Element && event.target.closest('button') !== null) return
  window.slate.window.toggleMaximize()
})

// A release anywhere ends the gesture, even outside the window.
document.addEventListener('pointerup', () => window.slate.window.endGesture())
document.addEventListener('pointercancel', () => window.slate.window.endGesture())

/* ------------------------------------------------------------------- note */

function writeNote(): void {
  if (saving !== undefined) {
    window.clearTimeout(saving)
    saving = undefined
  }
  window.slate.note.save(note.value)
}

function scheduleWrite(): void {
  if (saving !== undefined) window.clearTimeout(saving)
  saving = window.setTimeout(writeNote, SAVE_DEBOUNCE_MS)
}

/* -------------------------------------------------------------- accelerator */

const PUNCTUATION: Record<string, string> = {
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/'
}

const NAMED: Record<string, string> = {
  Space: 'Space',
  Tab: 'Tab',
  Enter: 'Enter',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right'
}

/**
 * The key of a combination, named the way an Electron accelerator expects it.
 * Physical codes are used rather than the produced character, so the same
 * combination reads the same on any layout.
 */
function keyName(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3)
  if (/^Digit[0-9]$/.test(code)) return code.slice(5)
  if (/^Numpad[0-9]$/.test(code)) return `num${code.slice(6)}`
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code
  const punctuation = PUNCTUATION[code]
  if (punctuation !== undefined) return punctuation
  return NAMED[code] ?? null
}

/** Keys that are modifiers themselves, not a combination to be had. */
const MODIFIER_CODES =
  /^(Control|Shift|Alt|Meta|OS|Super|Hyper|Fn)(Left|Right)?$|^(AltGraph|CapsLock|NumLock|ScrollLock|FnLock|Symbol|SymbolLock)$/

type CaptureOutcome =
  | { kind: 'accept'; accelerator: string }
  /** A modifier going down, or a bare key: keep waiting. */
  | { kind: 'ignore' }
  /** A key the layout cannot name, so no accelerator can be built from it. */
  | { kind: 'unnamed' }

/**
 * What a keypress means for the shortcut being captured. A key the layout has
 * no symbol for cannot be turned into an accelerator at all, and saying so is
 * the difference between "nothing happens" and a reason.
 */
function interpret(event: KeyboardEvent): CaptureOutcome {
  if (MODIFIER_CODES.test(event.code)) return { kind: 'ignore' }

  const key = keyName(event.code)
  if (key === null) return { kind: 'unnamed' }

  // Shift alone would shadow typing and capital letters; a real modifier is
  // what makes a global shortcut out of this.
  if (!event.ctrlKey && !event.metaKey && !event.altKey) return { kind: 'ignore' }

  const modifiers: string[] = []
  if (event.metaKey) modifiers.push(isMac ? 'Command' : 'Super')
  if (event.ctrlKey) modifiers.push(isMac ? 'Control' : 'CommandOrControl')
  if (event.altKey) modifiers.push('Alt')
  if (event.shiftKey) modifiers.push('Shift')

  return { kind: 'accept', accelerator: [...modifiers, key].join('+') }
}

/** `CommandOrControl+Alt+Space` -> `Ctrl + Alt + Space`. */
function format(accelerator: string): string {
  const name = (token: string): string => {
    switch (token) {
      case 'CommandOrControl':
        return isMac ? 'Cmd' : 'Ctrl'
      case 'Command':
        return 'Cmd'
      case 'Control':
        return 'Ctrl'
      case 'Alt':
        return isMac ? 'Option' : 'Alt'
      default:
        return token
    }
  }
  return accelerator
    .split('+')
    .map((token) => name(token.trim()))
    .join(' + ')
}

/* --------------------------------------------------------------- settings */

/**
 * The palette itself is the stylesheet's business: the main process hands the
 * choice to Chromium, and the window's `prefers-color-scheme` follows, so a
 * switch repaints the window without any further help. All the renderer has to
 * keep right is which of the three buttons is marked as chosen.
 */
function renderTheme(): void {
  for (const button of themeButtons) {
    button.setAttribute('aria-pressed', String(button.dataset['theme'] === currentTheme))
  }
}

async function applyTheme(theme: Theme): Promise<void> {
  currentTheme = await window.slate.settings.setTheme(theme)
  renderTheme()
}

function showStatus(message: string, error: boolean): void {
  if (statusTimer !== undefined) window.clearTimeout(statusTimer)
  statusLine.textContent = message
  statusLine.classList.toggle('error', error)
  statusTimer = window.setTimeout(() => {
    statusLine.textContent = ''
    statusLine.classList.remove('error')
  }, 6000)
}

function renderShortcut(): void {
  shortcutButton.textContent = format(currentShortcut)
}

function beginCapture(): void {
  capturing = true
  shortcutButton.classList.add('capturing')
  shortcutButton.textContent = 'Press a combination…'
  hint.textContent =
    'Esc cancels. Press a key with Ctrl or Alt — a combination the desktop claims (Super+…) never reaches the app.'
  statusLine.textContent = ''
}

function endCapture(): void {
  capturing = false
  shortcutButton.classList.remove('capturing')
  renderShortcut()
  hint.textContent = 'Click the shortcut, then press the new combination.'
}

/**
 * A combination the desktop owns never arrives: the desktop takes the keyboard
 * first, and what the user sees is a window that stopped listening. Ending the
 * capture when the window loses focus turns that silence into an answer.
 */
window.addEventListener('blur', () => {
  if (!capturing) return
  endCapture()
  showStatus('Capture cancelled — focus left the window.', false)
})

async function applyShortcut(accelerator: string): Promise<void> {
  const result = await window.slate.settings.setShortcut(accelerator)
  if (result.ok) {
    currentShortcut = accelerator
    endCapture()
    showStatus('Shortcut saved.', false)
  } else {
    showStatus(result.error ?? 'That shortcut could not be set.', true)
  }
}

function openSettings(): void {
  panel.hidden = false
  note.blur()
  if (capturing) endCapture()
  renderShortcut()
  renderTheme()
  shortcutButton.focus()
}

function closeSettings(): void {
  if (capturing) endCapture()
  panel.hidden = true
  note.focus()
}

/* ---------------------------------------------------------------- wiring */

note.addEventListener('input', scheduleWrite)
note.addEventListener('blur', writeNote)

// A hidden renderer is one that may not be shown again before the process
// ends, so the note is written out at the moment it disappears.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') writeNote()
})

window.addEventListener('beforeunload', writeNote)
window.slate.window.onFlush(writeNote)

window.slate.window.onShown(() => {
  if (panel.hidden) note.focus()
})

// The corners are rounded by CSS, which only makes sense while the window is
// floating: maximized, it fills the work area and its corners must be square.
window.slate.window.onMaximized((maximized) => {
  document.documentElement.classList.toggle('maximized', maximized)
})

window.slate.settings.onOpen(openSettings)

gear.addEventListener('click', openSettings)
hideButton.addEventListener('click', () => window.slate.window.hide())
doneButton.addEventListener('click', closeSettings)

themeGroup.addEventListener('click', (event) => {
  if (!(event.target instanceof Element)) return
  const button = event.target.closest<HTMLButtonElement>('button[data-theme]')
  const theme = button?.dataset['theme']
  if (theme === 'light' || theme === 'dark' || theme === 'system') void applyTheme(theme)
})

panel.addEventListener('mousedown', (event) => {
  if (event.target === panel) closeSettings()
})

shortcutButton.addEventListener('click', () => {
  if (capturing) endCapture()
  else beginCapture()
})

resetButton.addEventListener('click', () => {
  void applyShortcut(DEFAULT_SHORTCUT)
})

document.addEventListener(
  'keydown',
  (event) => {
    if (capturing) {
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape') {
        endCapture()
        return
      }
      if (event.repeat) return
      const outcome = interpret(event)
      if (outcome.kind === 'accept') void applyShortcut(outcome.accelerator)
      else if (outcome.kind === 'unnamed')
        showStatus('That key has no symbol in this keyboard layout — try another.', true)
      return
    }

    if (!panel.hidden) {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeSettings()
      }
      return
    }

    if ((event.ctrlKey || event.metaKey) && event.key === ',') {
      event.preventDefault()
      openSettings()
      return
    }

    // The note is a pop-up: the same key that summons it can dismiss it.
    if (event.key === 'Escape') {
      event.preventDefault()
      window.slate.window.hide()
    }
  },
  true
)

/* ------------------------------------------------------------------ start */

async function start(): Promise<void> {
  const [content, stored, state] = await Promise.all([
    window.slate.note.load(),
    window.slate.settings.get(),
    window.slate.window.getState()
  ])

  note.value = content
  note.setSelectionRange(content.length, content.length)
  note.focus()

  document.documentElement.classList.toggle('maximized', state.maximized)

  currentShortcut = stored.accelerator
  currentTheme = stored.theme
  renderShortcut()
  renderTheme()
  if (!stored.registered) {
    showStatus(`${format(stored.accelerator)} is not active — another app may own it.`, true)
  }
}

void start()
