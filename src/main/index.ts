import { join } from 'node:path'
import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  Tray,
  type MenuItemConstructorOptions
} from 'electron'
import type { Theme } from '@shared/api'
import { waitForCompositor } from './compositor'
import { loadNote, saveNote } from './note'
import {
  DEFAULT_SHORTCUT,
  defaultSettings,
  isTheme,
  readSettings,
  writeSettings,
  type Settings
} from './settings'
import { restoreBounds, trackWindowBounds } from './windowState'
import {
  beginMove,
  beginResize,
  RESIZE_EDGES,
  stop as stopGesture,
  toggleMaximize,
  type ResizeEdge
} from './windowFrame'

// A dev run keeps its own profile, so it can sit next to an installed Slate
// without fighting it over the single-instance lock or the note file.
if (!app.isPackaged) app.setPath('userData', `${app.getPath('userData')}-dev`)

let window: BrowserWindow | null = null
let tray: Tray | null = null
let quitting = false
let settings: Settings = defaultSettings()
/** The accelerator actually held right now; null when none could be claimed. */
let activeShortcut: string | null = null

/**
 * Accelerators are stored in Electron notation (`CommandOrControl+Alt+Space`)
 * but shown to a person, who reads them as key caps.
 */
function describe(accelerator: string): string {
  const name = (token: string): string => {
    switch (token) {
      case 'CommandOrControl':
        return process.platform === 'darwin' ? 'Cmd' : 'Ctrl'
      case 'Command':
        return 'Cmd'
      case 'Control':
        return 'Ctrl'
      case 'Alt':
        return process.platform === 'darwin' ? 'Option' : 'Alt'
      default:
        return token
    }
  }
  return accelerator
    .split('+')
    .map((token) => name(token.trim()))
    .join(' + ')
}

/* ------------------------------------------------------------------ window */

/**
 * The palette is a Chromium-level choice, not a renderer class: `nativeTheme`
 * is what the stylesheet's `prefers-color-scheme` answers to, so setting it
 * here repaints the window without the renderer being told anything. Applied
 * before the window is created, the very first frame is already the right
 * colour — a light Slate never flashes dark on the way up. `system` hands the
 * question back to the desktop and keeps following it as it changes.
 */
function applyTheme(theme: Theme): void {
  nativeTheme.themeSource = theme
}

function createWindow(): BrowserWindow {
  const bounds = restoreBounds()
  const created = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    ...(bounds.x !== null && bounds.y !== null ? { x: bounds.x, y: bounds.y } : {}),
    minWidth: 280,
    minHeight: 200,
    show: false,
    title: 'Slate',
    // Chromeless: the renderer draws the title bar, and the whole strip above
    // the note is a drag region. The window itself is transparent, as vocab's
    // overlay is: the renderer owns the entire shape, so no desktop
    // client-side decoration can round or clip it at its own radius. The
    // surface it paints is opaque. The window is only shown once the first
    // frame is ready, so the desktop never flashes through it.
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    // The shape is the renderer's, so no native shadow is asked for; on Linux
    // the compositor decides what a frameless window gets anyway.
    hasShadow: false,
    // The renderer's radius is the only rounding there may be: a desktop that
    // decorates frameless windows itself (Muffin) would cut the CSS corners at
    // a radius of its own.
    roundedCorners: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false
    }
  })

  trackWindowBounds(created)

  // The surface is rounded while the window floats; maximized, it fills the
  // work area and its corners must be square.
  const reportMaximized = (maximized: boolean): void => {
    if (!created.isDestroyed()) created.webContents.send('window:maximized', maximized)
  }
  created.on('maximize', () => reportMaximized(true))
  created.on('unmaximize', () => reportMaximized(false))

  created.once('ready-to-show', () => created.show())

  // Closing the window is hiding it: Slate stays in the tray, and the note is
  // one shortcut away. Quitting is the tray's job.
  created.on('close', (event) => {
    if (quitting) return
    event.preventDefault()
    created.hide()
  })

  created.on('hide', () => {
    created.webContents.send('note:flush')
    stopGesture()
    refreshTray()
  })

  created.on('show', () => {
    created.webContents.send('window:shown')
    refreshTray()
  })

  created.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    if ((input.control || input.meta) && input.key.toLowerCase() === 'q') {
      event.preventDefault()
      quit()
    }
    if (!app.isPackaged && input.key === 'F12') {
      event.preventDefault()
      created.webContents.toggleDevTools()
    }
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void created.loadURL(devUrl)
  else void created.loadFile(join(__dirname, '../renderer/index.html'))

  return created
}

function ensureWindow(): BrowserWindow {
  if (window === null || window.isDestroyed()) window = createWindow()
  return window
}

function showWindow(): BrowserWindow {
  const win = ensureWindow()
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  return win
}

function hideWindow(): void {
  window?.hide()
}

/**
 * The shortcut's contract: hidden is raised, raised and focused is hidden, and
 * raised but behind something is brought forward. That way one key both summons
 * the note and puts it away, without ever hiding a window the user is reaching
 * for.
 */
function toggleWindow(): void {
  const win = ensureWindow()
  if (win.isVisible() && !win.isMinimized()) {
    if (win.isFocused()) win.hide()
    else {
      win.show()
      win.focus()
    }
  } else {
    showWindow()
  }
}

function openSettings(): void {
  const win = showWindow()
  const send = (): void => win.webContents.send('settings:open')
  if (win.webContents.isLoadingMainFrame()) win.webContents.once('did-finish-load', send)
  else send()
}

/* -------------------------------------------------------------- shortcut */

type RegisterOutcome = { ok: true } | { ok: false; error: string }

function claim(accelerator: string): boolean {
  try {
    return globalShortcut.register(accelerator, toggleWindow)
  } catch {
    // A malformed accelerator makes Electron throw rather than return false.
    return false
  }
}

function registerShortcut(accelerator: string): RegisterOutcome {
  if (accelerator.trim().length === 0) {
    return { ok: false, error: 'The shortcut cannot be empty.' }
  }
  // Electron would refuse to register an accelerator twice, so a re-claim of
  // what is already held is a success, not a collision.
  if (accelerator === activeShortcut) return { ok: true }

  const previous = activeShortcut
  if (previous !== null) {
    globalShortcut.unregister(previous)
    activeShortcut = null
  }

  if (claim(accelerator)) {
    activeShortcut = accelerator
    return { ok: true }
  }

  // Put the working shortcut back: a refused change must not leave Slate with
  // none at all.
  if (previous !== null && claim(previous)) activeShortcut = previous
  return { ok: false, error: `${describe(accelerator)} is not available — another application may already use it.` }
}

/**
 * Claim the stored shortcut at startup, falling back to the default if the
 * stored one can no longer be had (another app took it, the keyboard layout
 * changed). The fallback is written back so Settings shows what is really held.
 */
function applyStoredShortcut(): void {
  if (registerShortcut(settings.toggleShortcut).ok) return

  if (settings.toggleShortcut !== DEFAULT_SHORTCUT && registerShortcut(DEFAULT_SHORTCUT).ok) {
    settings = { ...settings, toggleShortcut: DEFAULT_SHORTCUT }
    writeSettings(settings)
    console.warn(`Slate: the stored shortcut was unavailable; using ${describe(DEFAULT_SHORTCUT)}.`)
    return
  }

  console.warn('Slate: no global shortcut could be registered.')
}

/* ------------------------------------------------------------------- tray */

function trayIconPath(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'tray.png')
    : join(app.getAppPath(), 'resources', 'tray.png')
}

function refreshTray(): void {
  if (tray === null) return
  const visible = window !== null && !window.isDestroyed() && window.isVisible()
  const template: MenuItemConstructorOptions[] = [
    { label: visible ? 'Hide Slate' : 'Show Slate', click: toggleWindow },
    { label: 'Settings…', click: openSettings },
    { type: 'separator' },
    { label: 'Quit Slate', click: () => quit() }
  ]
  tray.setContextMenu(Menu.buildFromTemplate(template))
  tray.setToolTip(activeShortcut === null ? 'Slate' : `Slate — ${describe(activeShortcut)}`)
}

function createTray(): void {
  const icon = nativeImage.createFromPath(trayIconPath())
  if (icon.isEmpty()) throw new Error(`tray icon not found at ${trayIconPath()}`)
  tray = new Tray(icon)
  tray.on('click', () => toggleWindow())
  refreshTray()
}

function quit(): void {
  if (quitting) return
  quitting = true
  // Hiding first flushes the note out of the renderer (see the `hide` handler),
  // and the short pause lets that write land before the process goes.
  window?.hide()
  setTimeout(() => app.quit(), 150)
}

/* -------------------------------------------------------------------- ipc */

function registerIpc(): void {
  ipcMain.handle('note:load', () => loadNote())
  ipcMain.on('note:save', (_event, content: unknown) => {
    if (typeof content === 'string') saveNote(content)
  })

  ipcMain.handle('settings:get', () => ({
    accelerator: settings.toggleShortcut,
    registered: activeShortcut !== null,
    theme: settings.theme
  }))

  ipcMain.handle('settings:set-shortcut', (_event, accelerator: unknown) => {
    if (typeof accelerator !== 'string') return { ok: false, error: 'Invalid shortcut.' }
    const outcome = registerShortcut(accelerator)
    if (outcome.ok) {
      settings = { ...settings, toggleShortcut: accelerator }
      writeSettings(settings)
      refreshTray()
    }
    return outcome
  })

  // The theme is applied before it is written: `nativeTheme` is what the
  // stylesheet's `prefers-color-scheme` answers to, so the window repaints
  // immediately and the file only records what is already on screen.
  ipcMain.handle('settings:set-theme', (_event, theme: unknown) => {
    if (!isTheme(theme)) return settings.theme
    settings = { ...settings, theme }
    applyTheme(theme)
    writeSettings(settings)
    return settings.theme
  })

  ipcMain.on('window:hide', () => hideWindow())

  ipcMain.handle('window:get-state', () => ({
    maximized: window !== null && !window.isDestroyed() && window.isMaximized()
  }))

  ipcMain.on('frame:drag-start', () => {
    if (window !== null) beginMove(window)
  })
  ipcMain.on('frame:resize-start', (_event, edge: unknown) => {
    if (window === null) return
    if (typeof edge !== 'string' || !RESIZE_EDGES.includes(edge as ResizeEdge)) return
    beginResize(window, edge as ResizeEdge)
  })
  ipcMain.on('frame:gesture-end', () => stopGesture())
  ipcMain.on('frame:toggle-maximize', () => {
    if (window !== null) toggleMaximize(window)
  })
}

/* ---------------------------------------------------------------- startup */

async function bootstrap(): Promise<void> {
  settings = readSettings()
  applyTheme(settings.theme)
  Menu.setApplicationMenu(null)
  registerIpc()

  // Slate is resurrected by PM2 at login, before the desktop has a compositor.
  // Chromium decides a window's X visual when it creates it, and it only hands
  // out a transparent one to a compositing server's screen — so a window made
  // that early is opaque and its rounded corners are painted over black. Wait
  // for the compositor; a normal launch finds it already there.
  if (!(await waitForCompositor())) {
    console.warn('Slate: no compositing manager appeared; the window will be opaque.')
  }

  window = createWindow()

  try {
    createTray()
  } catch (error) {
    // Without a tray there is no Quit item; Ctrl+Q and the app menu still are.
    console.error('Slate: the tray icon could not be created:', error)
  }

  applyStoredShortcut()
  refreshTray()
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  // A second launch is a request to see the note, not a second note.
  app.on('second-instance', () => showWindow())
  app.on('activate', () => showWindow())
  // Slate lives in the tray: closing its window must not end the process.
  app.on('window-all-closed', () => undefined)
  // A logout or a `kill` reaches here without the tray's Quit: take the note
  // with it.
  app.on('before-quit', () => {
    quitting = true
    if (window !== null && !window.isDestroyed()) window.webContents.send('note:flush')
  })
  app.on('will-quit', () => globalShortcut.unregisterAll())
  app.whenReady().then(bootstrap).catch((error: unknown) => console.error('Slate: startup failed:', error))
}
