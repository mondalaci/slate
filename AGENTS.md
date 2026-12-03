# Slate

A plaintext note taker: one window, one textarea, one file. It lives in the tray
and a configurable global shortcut toggles it. Electron + electron-vite +
TypeScript, no UI framework, no runtime dependencies. Linux is the primary
target.

## Commands

```bash
npm run dev        # dev server + Electron with HMR
npm run build      # typecheck, then build main/preload/renderer into out/
npm start          # preview the production build
npm run typecheck  # tsc (main/preload) + tsc (renderer)
npm run dist:linux # electron-builder AppImage + deb
```

There is no linter or test runner.

**Do not visually or interactively test changes unless explicitly asked.** The
user does the visual and interaction testing; launching the app, taking
screenshots or driving it with xdotool is slow and disruptive. `npm run build`
and `npm run typecheck` are the verification that is expected.

## Architecture

```
src/main/index.ts        window lifecycle, tray, global shortcut, single instance,
                         IPC: note:load, note:save, settings:get,
                         settings:set-shortcut, window:hide; pushes settings:open,
                         window:shown, note:flush
src/main/windowState.ts  remembered position and size, debounced; off-screen
                         geometry is dropped, never restored onto a missing display
src/main/windowFrame.ts  frameless move and resize gestures: the renderer says
                         where a gesture started, this follows the cursor
src/main/settings.ts     settings.json (the toggle accelerator) with defaults
src/main/note.ts         note.txt, written through a temp file and a rename
src/preload/index.ts     the contextBridge surface, `window.slate`
src/shared/api.ts        the one description of that surface, used by both sides
src/renderer/            index.html, style.css, main.ts (title bar, textarea,
                         settings card, the resize borders)
src/renderer/src/assets/ JetBrainsMono-Regular.woff2, bundled (OFL, see
                         resources/fonts/JetBrainsMono-OFL.txt)
```

## Contracts worth not breaking

- **Closing hides; quitting is explicit.** `close` is prevented unless the app is
  quitting, so the process outlives its window. Quit is the tray menu or Ctrl+Q.
- **The shortcut's three states.** Hidden → raise. Visible and focused → hide.
  Visible and unfocused → raise, never hide. The point is that one key both
  summons and dismisses, without hiding a window the user is reaching for.
- **A refused accelerator changes nothing.** If the new combination cannot be
  registered, the previous one is reclaimed; Settings reports the failure.
- **Nothing typed is lost.** The renderer debounces writes (250 ms) and also
  writes on blur, on `visibilitychange`, on `note:flush` (sent when the window
  hides or the app quits) and on `beforeunload`.
- **The window geometry is only written when settled** (400 ms debounce), and the
  maximized/minimized rectangle is never recorded as the normal one.
- **The surface is translucent and rounded; the blur behind it is not ours.**
  The window is `transparent: true` with a fully transparent `backgroundColor`,
  and the tint, the `--radius` rounding, the hairline edge and the clipping of
  the title bar all live on `#surface`. They cannot live on `body`: a body's
  background and `overflow` are handed to the viewport, so it paints the whole
  square window and never clips its children to a radius. Blurring what is
  *behind* the window is the compositor's job (KWin, picom, Hyprland, or the
  Blur Cinnamon extension on Muffin) — an opaque `backgroundColor` or an opaque
  `--bg` puts a solid window back and silently kills that effect. A maximized
  window fills the work area, so it squares its corners (the `window:maximized`
  push).
- **The renderer is sandboxed** with `contextIsolation`; it reaches the main
  process only through the `window.slate` bridge, so keep the preload built as
  CommonJS.
- **A dev run uses its own profile** (`…-dev`), so it never collides with an
  installed Slate over the single-instance lock or the note file.
